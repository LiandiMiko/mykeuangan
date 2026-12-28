// @depends-on: error-messages.js, finance-analysis-core.js, native-bridge.js, ui-state.js
/* global DB, formatRupiah, escapeHtmlJS, renderHtml, mkActionAttrs, localToday */
/* ============================================================
   KILAS BALIK TAHUNAN — Gelombang 3 v3.29

   Rekap satu tahun KALENDER (1 Jan–31 Des; rekap per siklus gajian
   sudah ada di "Rekap Tahunan" ui-pro-reports.js) sebagai kartu
   "story" layar penuh + gambar PNG 1080×1350 yang bisa dibagikan.
   Modul ini HANYA membaca DB: tidak ada transaksi, pengaturan, atau
   baris server yang ditulis. Status tutup kartu musiman Dashboard
   dikelola web/lazy-modules.js (tanpa memuat modul ini).

   Aturan hitung mengikuti modul analisis:
   - total rupiah hanya transaksi IDR (FinanceAnalysisCore.isIdrTx:
     snapshot currency, lalu dompet pemiliknya); transaksi valas
     dihitung sebagai jumlah yang dilewati, tidak dijumlahkan;
   - utang/piutang/penyesuaian saldo bukan arus (isNonFlowCategory);
   - transfer antardompet hidup di DB.transfers, bukan transaksi.
     Penanda transfer lama (kategori "Transfer…", transferId,
     source 'transfer') tetap dibuang, sama seperti deteksi pola di
     finance-analysis-core.js dan finance-pro.js.

   Gambar yang dibagikan TIDAK pernah memuat keterangan bebas
   transaksi. Sakelar "Sembunyikan nominal" (bawaan aktif) membuang
   semua rupiah dari gambar — hanya persentase, peringkat, jumlah
   hari, dan jumlah target. Tampilan dalam aplikasi memakai
   formatRupiah, jadi mode sembunyi nominal tetap dihormati.
   ============================================================ */
(function (root) {
  'use strict';

  const MIN_TX = 10;
  const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
  const SHEET_ID = 'mkKilasBalikSheet';
  const STYLE_ID = 'mkKilasBalikStyle';
  const IMG_W = 1080;
  const IMG_H = 1350;

  /* ---------------- Fungsi murni (diuji tests/v329-kilas-balik) ---------------- */

  function isoDay(value) {
    const s = String(value || '').slice(0, 10);
    return ISO_DAY.test(s) ? s : '';
  }

  // Nomor hari UTC — selisih hari tidak bergeser oleh zona waktu
  // perangkat (tes jalan di TZ=UTC dan TZ=Asia/Jakarta).
  function dayNumber(iso) {
    const m = ISO_DAY.exec(iso);
    return Math.round(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86400000);
  }

  function round1(n) { return Math.round(n * 10) / 10; }

  // Desember = tahun berjalan (rekap boleh dibuka akhir tahun);
  // bulan lain = tahun lalu yang sudah lengkap.
  function defaultRecapYear(todayIso) {
    const today = isoDay(todayIso);
    if (!today) return '';
    const y = Number(today.slice(0, 4));
    return String(today.slice(5, 7) === '12' ? y : y - 1);
  }

  function isTransferLikeTx(tx) {
    if (!tx) return false;
    if (tx.transferId || tx.isTransfer) return true;
    if (String(tx.source || '').toLowerCase() === 'transfer') return true;
    return /^transfer\b/i.test(String(tx.kategori || '').trim());
  }

  function coreLib(core) {
    const lib = core || root.FinanceAnalysisCore;
    if (!lib || typeof lib.isIdrTx !== 'function') throw new Error('FinanceAnalysisCore belum termuat');
    return lib;
  }

  function isFlowTx(tx, core) {
    return Boolean(tx) && (tx.tipe === 'Pemasukan' || tx.tipe === 'Pengeluaran')
      && !core.isNonFlowCategory(tx.kategori) && !isTransferLikeTx(tx);
  }

  // Snapshot portofolio pertama vs terakhir di tahun itu. Snapshot
  // dimuat terbatas (30 hari terakhir), jadi hasilnya sering null —
  // kartu cukup dilewati, bukan diisi tebakan.
  function netWorthChange(snapshots, year) {
    const list = (Array.isArray(snapshots) ? snapshots : [])
      .map((s) => ({ tanggal: isoDay(s && s.tanggal), total: Number(s && s.total) }))
      .filter((s) => s.tanggal && s.tanggal.slice(0, 4) === year && Number.isFinite(s.total))
      .sort((a, b) => (a.tanggal < b.tanggal ? -1 : a.tanggal > b.tanggal ? 1 : 0));
    if (list.length < 2) return null;
    const first = list[0];
    const last = list[list.length - 1];
    if (first.tanggal === last.tanggal) return null;
    return {
      from: first.tanggal,
      to: last.tanggal,
      start: Math.round(first.total),
      end: Math.round(last.total),
      change: Math.round(last.total - first.total),
      changePct: first.total > 0 ? round1((last.total - first.total) / first.total * 100) : null
    };
  }

  // Target tercapai = saldo terkumpul >= target. Tanggal capai
  // diambil dari riwayat target (entri tertua yang menembus target);
  // target tanpa riwayat tidak bisa ditanggali, jadi hanya dihitung
  // untuk tahun rekap bawaan (rekap "saat ini").
  function goalsReachedInYear(goals, goalHistory, year, undatedYear) {
    const history = Array.isArray(goalHistory) ? goalHistory : [];
    return (Array.isArray(goals) ? goals : [])
      .filter((g) => g && Number(g.targetAmount) > 0 && Number(g.currentAmount) >= Number(g.targetAmount))
      .map((g) => {
        const target = Number(g.targetAmount);
        const hits = history
          .filter((h) => h && String(h.goal_id || '') === String(g.id)
            && Number(h.new_current_amount) >= (Number(h.new_target_amount) > 0 ? Number(h.new_target_amount) : target))
          .map((h) => isoDay(h.created_at))
          .filter(Boolean)
          .sort();
        return { name: String(g.name || '').trim(), reachedOn: hits[0] || '' };
      })
      .filter((g) => (g.reachedOn ? g.reachedOn.slice(0, 4) === year : Boolean(year) && year === undatedYear));
  }

  function computeKilasBalik(input) {
    const opts = input || {};
    const core = coreLib(opts.core);
    const today = isoDay(opts.today);
    const year = /^\d{4}$/.test(String(opts.year || '')) ? String(opts.year) : defaultRecapYear(today);
    const wallets = Array.isArray(opts.wallets) ? opts.wallets : [];
    const start = year + '-01-01';
    const end = year + '-12-31';
    const lastDay = today && today < end ? today : end;

    let income = 0;
    let expense = 0;
    let txCount = 0;
    let foreignCount = 0;
    let firstDate = '';
    let biggest = null;
    const spendDays = new Set();
    const monthly = new Array(12).fill(0);
    const cats = new Map();

    (Array.isArray(opts.transactions) ? opts.transactions : []).forEach((tx) => {
      const tanggal = isoDay(tx && tx.tanggal);
      if (!tanggal || tanggal < start || tanggal > end || !isFlowTx(tx, core)) return;
      const amount = Number(tx.nominal) || 0;
      if (amount <= 0) return;
      if (!firstDate || tanggal < firstDate) firstDate = tanggal;
      // Hari belanja dihitung dari semua mata uang: belanja valas
      // tetap belanja, walau nominalnya tidak masuk total rupiah.
      if (tx.tipe === 'Pengeluaran') spendDays.add(tanggal);
      if (!core.isIdrTx(tx, wallets)) { foreignCount += 1; return; }
      txCount += 1;
      if (tx.tipe === 'Pemasukan') { income += amount; return; }
      expense += amount;
      monthly[Number(tanggal.slice(5, 7)) - 1] += amount;
      const label = core.cleanCategoryLabel(tx.kategori) || '-';
      const key = core.normalizeCategoryKey(label);
      const row = cats.get(key) || { category: label, amount: 0 };
      row.amount += amount;
      cats.set(key, row);
      if (!biggest || amount > biggest.amount || (amount === biggest.amount && tanggal < biggest.tanggal)) {
        biggest = { category: label, tanggal, amount };
      }
    });

    const share = (part) => (expense > 0 ? round1(part / expense * 100) : 0);
    const topCategories = Array.from(cats.values())
      .sort((a, b) => b.amount - a.amount || a.category.localeCompare(b.category))
      .slice(0, 3)
      .map((c, i) => ({ rank: i + 1, category: c.category, amount: Math.round(c.amount), sharePct: share(c.amount) }));

    let peakMonth = null;
    monthly.forEach((amt, i) => {
      if (amt > 0 && (!peakMonth || amt > peakMonth.raw)) {
        peakMonth = { month: i + 1, period: year + '-' + String(i + 1).padStart(2, '0'), raw: amt };
      }
    });
    if (peakMonth) {
      peakMonth = { month: peakMonth.month, period: peakMonth.period, amount: Math.round(peakMonth.raw), sharePct: share(peakMonth.raw) };
    }

    // Hari tanpa pengeluaran dihitung sejak catatan pertama di tahun
    // itu (bukan 1 Jan): bulan sebelum pengguna mulai mencatat tidak
    // ikut jadi "hari hemat". Tahun berjalan berhenti di hari ini.
    let noSpend = null;
    if (firstDate && firstDate <= lastDay) {
      const trackedDays = dayNumber(lastDay) - dayNumber(firstDate) + 1;
      let spent = 0;
      spendDays.forEach((d) => { if (d >= firstDate && d <= lastDay) spent += 1; });
      noSpend = { days: trackedDays - spent, trackedDays, since: firstDate };
    }

    const incomeTotal = Math.round(income);
    const expenseTotal = Math.round(expense);
    return {
      year,
      enough: txCount >= MIN_TX,
      minTx: MIN_TX,
      txCount,
      foreignCount,
      income: incomeTotal,
      expense: expenseTotal,
      net: incomeTotal - expenseTotal,
      savingsRatePct: income > 0 ? round1((income - expense) / income * 100) : null,
      topCategories,
      peakMonth,
      biggestExpense: biggest ? { category: biggest.category, tanggal: biggest.tanggal, amount: Math.round(biggest.amount) } : null,
      noSpend,
      netWorth: netWorthChange(opts.snapshots, year),
      goalsReached: goalsReachedInYear(opts.goals, opts.goalHistory, year, defaultRecapYear(today))
    };
  }

  // Tahun yang punya transaksi arus (tidak melewati tahun berjalan —
  // transaksi bertanggal depan tidak membuka tahun baru). Tahun
  // bawaan selalu ikut supaya pemilih tidak pernah kosong.
  function recapYearsWithData(transactions, todayIso, core) {
    const lib = coreLib(core);
    const today = isoDay(todayIso);
    const maxYear = today ? today.slice(0, 4) : '9999';
    const years = new Set();
    (Array.isArray(transactions) ? transactions : []).forEach((tx) => {
      const tanggal = isoDay(tx && tx.tanggal);
      if (tanggal && tanggal.slice(0, 4) <= maxYear && isFlowTx(tx, lib)) years.add(tanggal.slice(0, 4));
    });
    const fallback = defaultRecapYear(today);
    if (fallback) years.add(fallback);
    return Array.from(years).sort().reverse();
  }

  /* ---------------- Format & teks ---------------- */

  function tr(key, vars) {
    let s = typeof root.t === 'function' ? root.t(key) : key;
    Object.keys(vars || {}).forEach((k) => { s = s.split('{' + k + '}').join(String(vars[k])); });
    return s;
  }

  function isEnglish() {
    try { return Boolean(root.localStorage) && root.localStorage.getItem('lang') === 'en'; } catch (_) { return false; }
  }

  function decimalText(value, en) {
    return en ? String(value) : String(value).replace('.', ',');
  }

  function formatPct(n, en) {
    const v = Math.abs(n) >= 10 ? Math.round(n) : round1(n);
    return (v < 0 ? '−' : '') + decimalText(Math.abs(v), en) + '%';
  }

  function signedPct(n, en) {
    return (n > 0 ? '+' : '') + formatPct(n, en);
  }

  function formatCount(n, en) {
    return new Intl.NumberFormat(en ? 'en-US' : 'id-ID').format(Number(n) || 0);
  }

  // Ringkas untuk gambar: "Rp 12,3 jt" / "Rp 12.3M".
  function compactRupiah(amount, en) {
    const n = Math.round(Number(amount) || 0);
    const abs = Math.abs(n);
    const sign = n < 0 ? '−' : '';
    const units = en
      ? [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']]
      : [[1e12, ' T'], [1e9, ' M'], [1e6, ' jt'], [1e3, ' rb']];
    for (const [base, suffix] of units) {
      if (abs >= base) {
        const v = abs / base;
        return sign + 'Rp ' + decimalText(v >= 100 ? Math.round(v) : round1(v), en) + suffix;
      }
    }
    return sign + 'Rp ' + abs;
  }

  function monthName(month, en) {
    return new Intl.DateTimeFormat(en ? 'en-GB' : 'id-ID', { month: 'long', timeZone: 'UTC' })
      .format(new Date(Date.UTC(2000, month - 1, 1)));
  }

  function shortDate(iso, en, withYear) {
    const m = ISO_DAY.exec(iso || '');
    if (!m) return '';
    const fmt = withYear ? { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' } : { day: 'numeric', month: 'short', timeZone: 'UTC' };
    return new Intl.DateTimeFormat(en ? 'en-GB' : 'id-ID', fmt)
      .format(new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))));
  }

  // Model teks gambar. hideAmounts=true: TIDAK ada rupiah di mana pun
  // (dikunci tes). Keterangan transaksi tidak pernah masuk model.
  function buildShareModel(recap, opts) {
    const o = opts || {};
    const en = Boolean(o.en);
    const hide = o.hideAmounts !== false;
    const money = (n) => compactRupiah(n, en);
    const withMoney = (text, n) => (hide ? text : text + ' · ' + money(n));
    const tiles = [];
    if (recap.peakMonth) {
      tiles.push({
        label: tr('kb.peak_month'),
        value: monthName(recap.peakMonth.month, en),
        note: withMoney(tr('kb.img_peak_share', { pct: formatPct(recap.peakMonth.sharePct, en) }), recap.peakMonth.amount)
      });
    }
    if (recap.biggestExpense) {
      tiles.push({
        label: tr('kb.biggest'),
        value: recap.biggestExpense.category,
        note: withMoney(shortDate(recap.biggestExpense.tanggal, en, false), recap.biggestExpense.amount)
      });
    }
    if (recap.noSpend) {
      tiles.push({
        label: tr('kb.nospend_eyebrow'),
        value: tr('kb.img_days', { n: formatCount(recap.noSpend.days, en) }),
        note: tr('kb.img_of_days', { total: formatCount(recap.noSpend.trackedDays, en) })
      });
    }
    const goals = recap.goalsReached.length;
    const goalsText = goals ? tr('kb.img_goals', { n: formatCount(goals, en) }) : '';
    if (recap.netWorth && (recap.netWorth.changePct !== null || !hide)) {
      const pct = recap.netWorth.changePct !== null ? signedPct(recap.netWorth.changePct, en) : '';
      tiles.push({
        label: tr('kb.networth'),
        value: hide ? pct : (recap.netWorth.change > 0 ? '+' : '') + money(recap.netWorth.change),
        note: [hide ? '' : pct, goalsText].filter(Boolean).join(' · ')
      });
    } else if (goals) {
      tiles.push({ label: tr('kb.goals'), value: goalsText, note: '' });
    }
    return {
      year: recap.year,
      eyebrow: tr('kb.intro_eyebrow'),
      subtitle: tr('kb.img_tx', { n: formatCount(recap.txCount, en) }),
      hero: recap.savingsRatePct === null ? null : { label: tr('kb.savings_rate'), value: formatPct(recap.savingsRatePct, en) },
      flows: hide ? [] : [
        { label: tr('kb.income'), value: money(recap.income) },
        { label: tr('kb.expense'), value: money(recap.expense) },
        { label: tr('kb.net'), value: (recap.net > 0 ? '+' : '') + money(recap.net) }
      ],
      categoriesLabel: tr('kb.cat_eyebrow'),
      categories: recap.topCategories.map((c) => ({
        rank: c.rank,
        label: c.category,
        share: c.sharePct,
        value: hide ? formatPct(c.sharePct, en) : formatPct(c.sharePct, en) + ' · ' + money(c.amount)
      })),
      tiles: tiles.slice(0, 4),
      footer: tr('kb.img_footer')
    };
  }

  /* ---------------- Gambar PNG (canvas) ---------------- */

  function readBrandRgb() {
    try {
      const raw = root.getComputedStyle(root.document.documentElement).getPropertyValue('--color-brand-rgb').trim();
      const parts = raw.split(/[\s,/]+/).map(Number).filter((n) => Number.isFinite(n));
      if (parts.length >= 3) return parts.slice(0, 3);
    } catch (_) { /* pakai warna bawaan di bawah */ }
    return [23, 107, 77];
  }

  function relLuminance(rgb) {
    const f = (v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
  }

  // Brand gelap (forest/pixel) diterangkan supaya tetap terbaca di
  // latar navy; brand terang (Ramp) dipakai apa adanya.
  function accentOnDark(rgb) {
    if (relLuminance(rgb) >= 0.18) return rgb;
    return rgb.map((v) => Math.round(v + (255 - v) * 0.45));
  }

  function rgba(rgb, a) { return 'rgba(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ',' + a + ')'; }

  function roundRectPath(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  function fitText(ctx, text, maxWidth) {
    const s = String(text || '');
    if (ctx.measureText(s).width <= maxWidth) return s;
    let out = s;
    while (out.length > 1 && ctx.measureText(out + '…').width > maxWidth) out = out.slice(0, -1);
    return out.trimEnd() + '…';
  }

  const FONT = '"Plus Jakarta Sans", "Inter", ui-sans-serif, system-ui, sans-serif';
  function font(weight, size) { return weight + ' ' + size + 'px ' + FONT; }

  async function ensureShareFont() {
    const fonts = root.document && root.document.fonts;
    if (!fonts || typeof fonts.load !== 'function') return;
    try {
      await Promise.all([fonts.load('800 120px "Plus Jakarta Sans"'), fonts.load('600 32px "Plus Jakarta Sans"')]);
    } catch (_) { /* font sistem tetap terbaca */ }
  }

  function paintShareImage(ctx, model, brandRgb) {
    const W = IMG_W;
    const H = IMG_H;
    const PAD = 84;
    const accent = accentOnDark(brandRgb);
    const ink = '#ffffff';
    const muted = '#cbd5e1';
    const soft = '#94a3b8';

    ctx.fillStyle = '#0b1220';
    ctx.fillRect(0, 0, W, H);
    const glowA = ctx.createRadialGradient(W * 0.88, 90, 20, W * 0.88, 90, 760);
    glowA.addColorStop(0, rgba(brandRgb, 0.55));
    glowA.addColorStop(1, rgba(brandRgb, 0));
    ctx.fillStyle = glowA;
    ctx.fillRect(0, 0, W, H);
    const glowB = ctx.createRadialGradient(60, H - 40, 20, 60, H - 40, 680);
    glowB.addColorStop(0, rgba(brandRgb, 0.28));
    glowB.addColorStop(1, rgba(brandRgb, 0));
    ctx.fillStyle = glowB;
    ctx.fillRect(0, 0, W, H);

    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.fillStyle = rgba(accent, 1);
    ctx.font = font(800, 30);
    if ('letterSpacing' in ctx) ctx.letterSpacing = '6px';
    ctx.fillText(model.eyebrow.toUpperCase(), PAD, 138);
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
    ctx.fillStyle = ink;
    ctx.font = font(800, 188);
    ctx.fillText(model.year, PAD - 8, 322);
    ctx.fillStyle = muted;
    ctx.font = font(600, 36);
    ctx.fillText(fitText(ctx, model.subtitle, W - PAD * 2), PAD, 382);

    // Panel utama: rasio menabung (+ arus kas bila nominal tampil).
    // Tata letak vertikal: panel 420–580, kategori 638–918, petak
    // 934–1234, kaki 1294 — tidak ada yang bertumpuk di 1350 px.
    let y = 420;
    const panelH = 160;
    roundRectPath(ctx, PAD, y, W - PAD * 2, panelH, 32);
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 2;
    ctx.stroke();
    const heroX = PAD + 40;
    if (model.hero) {
      ctx.fillStyle = muted;
      ctx.font = font(600, 28);
      ctx.fillText(model.hero.label, heroX, y + 56);
      ctx.fillStyle = ink;
      ctx.font = font(800, 84);
      ctx.fillText(model.hero.value, heroX - 2, y + 138);
    } else {
      ctx.fillStyle = muted;
      ctx.font = font(600, 30);
      ctx.fillText(fitText(ctx, model.subtitle, W - PAD * 2 - 80), heroX, y + 96);
    }
    if (model.flows.length) {
      const colX = W / 2 + 40;
      ctx.textAlign = 'left';
      model.flows.forEach((f, i) => {
        const rowY = y + 52 + i * 44;
        ctx.fillStyle = soft;
        ctx.font = font(600, 24);
        ctx.fillText(f.label, colX, rowY);
        ctx.fillStyle = ink;
        ctx.font = font(700, 28);
        ctx.textAlign = 'right';
        ctx.fillText(f.value, W - PAD - 40, rowY);
        ctx.textAlign = 'left';
      });
    }

    // Kategori teratas: peringkat + persentase (+ nominal opsional).
    y += panelH + 58;
    ctx.fillStyle = muted;
    ctx.font = font(700, 28);
    ctx.fillText(model.categoriesLabel, PAD, y);
    y += 22;
    const badgeText = relLuminance(accent) > 0.4 ? '#0b1220' : '#ffffff';
    model.categories.forEach((c) => {
      const rowTop = y;
      ctx.beginPath();
      ctx.arc(PAD + 26, rowTop + 30, 26, 0, Math.PI * 2);
      ctx.fillStyle = rgba(accent, 1);
      ctx.fill();
      ctx.fillStyle = badgeText;
      ctx.font = font(800, 28);
      ctx.textAlign = 'center';
      ctx.fillText(String(c.rank), PAD + 26, rowTop + 40);
      ctx.textAlign = 'right';
      ctx.fillStyle = ink;
      ctx.font = font(700, 30);
      const valueW = ctx.measureText(c.value).width;
      ctx.fillText(c.value, W - PAD, rowTop + 40);
      ctx.textAlign = 'left';
      ctx.font = font(700, 34);
      ctx.fillText(fitText(ctx, c.label, W - PAD * 2 - 90 - valueW - 24), PAD + 74, rowTop + 42);
      roundRectPath(ctx, PAD + 74, rowTop + 60, W - PAD * 2 - 74, 10, 5);
      ctx.fillStyle = 'rgba(255,255,255,0.10)';
      ctx.fill();
      const barW = Math.max(10, (W - PAD * 2 - 74) * Math.min(1, Math.max(0, c.share / 100)));
      roundRectPath(ctx, PAD + 74, rowTop + 60, barW, 10, 5);
      ctx.fillStyle = rgba(accent, 1);
      ctx.fill();
      y += 86;
    });

    // Petak 2 kolom: bulan terboros, pengeluaran terbesar, hari tanpa
    // pengeluaran, kekayaan/target.
    const gap = 20;
    const tileW = (W - PAD * 2 - gap) / 2;
    const tileH = 140;
    const tilesTop = Math.max(y + 16, 930);
    model.tiles.forEach((tile, i) => {
      // Jumlah petak ganjil: petak terakhir selebar dua kolom.
      const wide = i === model.tiles.length - 1 && model.tiles.length % 2 === 1;
      const w = wide ? W - PAD * 2 : tileW;
      const tx = PAD + (i % 2) * (tileW + gap);
      const ty = tilesTop + Math.floor(i / 2) * (tileH + gap);
      roundRectPath(ctx, tx, ty, w, tileH, 28);
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.10)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = soft;
      ctx.font = font(600, 22);
      ctx.fillText(fitText(ctx, tile.label, w - 56), tx + 28, ty + 42);
      ctx.fillStyle = ink;
      ctx.font = font(800, 40);
      ctx.fillText(fitText(ctx, tile.value, w - 56), tx + 28, ty + 90);
      if (tile.note) {
        ctx.fillStyle = muted;
        ctx.font = font(600, 22);
        ctx.fillText(fitText(ctx, tile.note, w - 56), tx + 28, ty + 122);
      }
    });

    ctx.fillStyle = ink;
    ctx.font = font(800, 30);
    ctx.fillText('MyKeuGuech', PAD, H - 56);
    ctx.fillStyle = soft;
    ctx.font = font(600, 22);
    ctx.textAlign = 'right';
    ctx.fillText(model.footer, W - PAD, H - 58);
    ctx.textAlign = 'left';
  }

  async function renderShareCanvas(model) {
    await ensureShareFont();
    const canvas = root.document.createElement('canvas');
    canvas.width = IMG_W;
    canvas.height = IMG_H;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D tidak tersedia');
    paintShareImage(ctx, model, readBrandRgb());
    return canvas;
  }

  function canvasToBlob(canvas) {
    return new Promise((resolve, reject) => {
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Gambar kosong'))), 'image/png');
    });
  }

  /* ---------------- Sheet story layar penuh ---------------- */

  const STYLE_CSS = `
html.mk-kb-open, html.mk-kb-open body { overflow: hidden; }
.mk-kb-sheet { position: fixed; inset: 0; z-index: 85; display: flex; flex-direction: column; padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left); }
.mk-kb-sheet:focus { outline: none; }
.mk-kb-sheet.mk-kb-enter { animation: mkKbSheetIn 260ms cubic-bezier(0.22, 1, 0.36, 1); }
@keyframes mkKbSheetIn { from { opacity: 0; transform: translateY(18px); } }
.mk-kb-segs { display: flex; gap: 6px; }
.mk-kb-seg { flex: 1; height: 4px; border-radius: 999px; background: rgb(148 163 184 / 0.35); overflow: hidden; }
.mk-kb-seg > span { display: block; height: 100%; background: rgb(var(--color-brand-rgb)); transform: scaleX(0); transform-origin: left; transition: transform 240ms cubic-bezier(0.22, 1, 0.36, 1); }
.mk-kb-seg.mk-kb-done > span, .mk-kb-seg.mk-kb-active > span { transform: scaleX(1); }
.mk-kb-track { flex: 1; min-height: 0; display: flex; overflow-x: auto; overflow-y: hidden; scroll-snap-type: x mandatory; overscroll-behavior-x: contain; scroll-behavior: smooth; scrollbar-width: none; }
.mk-kb-track::-webkit-scrollbar { display: none; }
.mk-kb-track:focus-visible { outline: 2px solid rgb(var(--color-brand-rgb)); outline-offset: -4px; }
.mk-kb-slide { flex: 0 0 100%; min-width: 0; scroll-snap-align: center; scroll-snap-stop: always; display: flex; justify-content: center; align-items: stretch; padding: 8px 16px 12px; }
.mk-kb-card { position: relative; isolation: isolate; width: 100%; max-width: 440px; display: flex; flex-direction: column; gap: 14px; overflow-y: auto; border-radius: 28px; padding: 28px 24px; background: #ffffff; border: 1px solid rgb(226 232 240); box-shadow: 0 1px 2px rgb(15 23 42 / 0.05), 0 18px 40px -20px rgb(15 23 42 / 0.28); }
.mk-kb-card::before { content: ''; position: absolute; inset: 0; z-index: -1; border-radius: inherit; pointer-events: none; background: radial-gradient(120% 70% at 100% 0%, rgb(var(--color-brand-rgb) / 0.16), transparent 62%), radial-gradient(90% 55% at 0% 100%, rgb(var(--color-brand-rgb) / 0.09), transparent 66%); }
.mk-kb-card > :nth-child(2) { margin-top: auto; }
.mk-kb-card > :last-child { margin-bottom: auto; }
html.dark .mk-kb-card { background: rgb(15 23 42); border-color: rgb(30 41 59); box-shadow: 0 18px 44px -22px rgb(0 0 0 / 0.7); }
html.dark .mk-kb-card::before { background: radial-gradient(120% 70% at 100% 0%, rgb(var(--color-brand-rgb) / 0.24), transparent 62%), radial-gradient(90% 55% at 0% 100%, rgb(var(--color-brand-rgb) / 0.12), transparent 66%); }
.mk-kb-display { font-family: 'Plus Jakarta Sans', 'Inter', ui-sans-serif, system-ui, sans-serif; font-weight: 800; letter-spacing: -0.035em; line-height: 0.95; font-variant-numeric: tabular-nums; font-size: clamp(3rem, 15vw, 4.5rem); }
.mk-kb-year { font-size: clamp(5rem, 30vw, 8.5rem); }
.mk-kb-heading { font-family: 'Plus Jakarta Sans', 'Inter', ui-sans-serif, system-ui, sans-serif; letter-spacing: -0.02em; }
.mk-kb-rise { opacity: 0; transform: translateY(10px); }
.mk-kb-slide.mk-kb-seen .mk-kb-rise { opacity: 1; transform: none; transition: opacity 320ms ease-out, transform 420ms cubic-bezier(0.22, 1, 0.36, 1); transition-delay: calc(var(--i, 0) * 45ms); }
.mk-kb-bar > span { display: block; height: 100%; border-radius: inherit; transform-origin: left; transform: scaleX(0); }
.mk-kb-slide.mk-kb-seen .mk-kb-bar > span { transform: scaleX(var(--w, 0)); transition: transform 620ms cubic-bezier(0.22, 1, 0.36, 1); transition-delay: calc(var(--i, 0) * 45ms + 120ms); }
.mk-kb-sheet input[type="checkbox"] { width: 20px; height: 20px; accent-color: rgb(var(--color-brand-rgb)); flex-shrink: 0; }
.mk-kb-preview { aspect-ratio: 4 / 5; }
@media (prefers-reduced-motion: reduce) {
  .mk-kb-sheet.mk-kb-enter { animation: none; }
  .mk-kb-track { scroll-behavior: auto; }
  .mk-kb-rise, .mk-kb-slide.mk-kb-seen .mk-kb-rise { opacity: 1; transform: none; transition: none; }
  .mk-kb-bar > span, .mk-kb-slide.mk-kb-seen .mk-kb-bar > span { transform: scaleX(var(--w, 0)); transition: none; }
  .mk-kb-seg > span { transition: none; }
}
`;

  const kb = {
    sheet: null,
    track: null,
    opener: null,
    index: 0,
    count: 0,
    year: '',
    years: [],
    recap: null,
    hideAmounts: true,
    raf: 0,
    previewUrl: '',
    previewSeq: 0,
    sharing: false
  };

  function reducedMotion() {
    return typeof root.matchMedia === 'function' && root.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function todayIso() {
    return typeof localToday === 'function' ? localToday() : isoDay(new Date().toISOString());
  }

  function ensureStyle() {
    const doc = root.document;
    if (doc.getElementById(STYLE_ID)) return;
    const style = doc.createElement('style');
    style.id = STYLE_ID;
    style.textContent = STYLE_CSS;
    doc.head.appendChild(style);
  }

  function esc(v) { return escapeHtmlJS(v); }
  function rupiah(n) { return formatRupiah(Math.round(Number(n) || 0)); }
  function signedRupiah(n) { return (n > 0 ? '+' : n < 0 ? '−' : '') + rupiah(Math.abs(n)); }

  function eyebrow(icon, text, i) {
    return `<p class="mk-kb-rise flex items-center gap-2 text-xs font-extrabold uppercase tracking-widest text-brand dark:text-brand-ink" style="--i:${i}"><i class="ph ph-${icon} text-base" aria-hidden="true"></i><span>${esc(text)}</span></p>`;
  }

  function barRow(label, value, ratio, i, extraClass) {
    return `<div class="mk-kb-rise" style="--i:${i}">
        <div class="flex items-baseline justify-between gap-3">
          <span class="text-sm font-semibold text-slate-600 dark:text-slate-300">${esc(label)}</span>
          <span class="text-sm font-extrabold tabular-nums text-slate-900 dark:text-white mk-privacy-target ${extraClass || ''}">${esc(value)}</span>
        </div>
        <div class="mk-kb-bar mt-2 h-2 rounded-full bg-slate-200 dark:bg-slate-800"><span class="bg-brand" style="--w:${Math.max(0, Math.min(1, ratio)).toFixed(3)}"></span></div>
      </div>`;
  }

  function introSlide(r, en) {
    return `
      ${eyebrow('sparkle', tr('kb.intro_eyebrow'), 0)}
      <p class="mk-kb-rise mk-kb-display mk-kb-year text-slate-900 dark:text-white" style="--i:1">${esc(r.year)}</p>
      <h3 class="mk-kb-rise mk-kb-heading text-2xl font-extrabold text-slate-900 dark:text-white" style="--i:2">${esc(tr('kb.intro_title'))}</h3>
      <p class="mk-kb-rise text-base font-semibold text-slate-700 dark:text-slate-200" style="--i:3">${esc(tr('kb.intro_tx', { n: formatCount(r.txCount, en) }))}</p>
      ${r.foreignCount ? `<p class="mk-kb-rise text-xs font-semibold text-slate-600 dark:text-slate-400" style="--i:4">${esc(tr('kb.intro_foreign', { n: formatCount(r.foreignCount, en) }))}</p>` : ''}
      <p class="mk-kb-rise pt-2 flex items-center gap-2 text-xs font-semibold text-slate-600 dark:text-slate-400" style="--i:5"><i class="ph ph-arrow-right text-base" aria-hidden="true"></i><span>${esc(tr('kb.intro_hint'))}</span></p>`;
  }

  function flowSlide(r, en) {
    const max = Math.max(r.income, r.expense, 1);
    let sentence = tr('kb.savings_none');
    if (r.savingsRatePct !== null) {
      sentence = r.savingsRatePct >= 0
        ? tr('kb.savings_pos', { n: decimalText(Math.max(0, Math.round(r.savingsRatePct)), en) })
        : tr('kb.savings_neg');
    }
    return `
      ${eyebrow('scales', tr('kb.flow_eyebrow'), 0)}
      <p class="mk-kb-rise text-sm font-bold text-slate-600 dark:text-slate-300" style="--i:1">${esc(tr('kb.savings_rate'))}</p>
      <p class="mk-kb-rise mk-kb-display text-slate-900 dark:text-white" style="--i:2">${r.savingsRatePct === null ? '—' : esc(formatPct(r.savingsRatePct, en))}</p>
      <p class="mk-kb-rise text-sm font-semibold text-slate-700 dark:text-slate-200" style="--i:3">${esc(sentence)}</p>
      <div class="mt-2 space-y-4">
        ${barRow(tr('kb.income'), rupiah(r.income), r.income / max, 4, '')}
        ${barRow(tr('kb.expense'), rupiah(r.expense), r.expense / max, 5, '')}
        <div class="mk-kb-rise flex items-baseline justify-between gap-3 pt-3 border-t border-slate-200 dark:border-slate-800" style="--i:6">
          <span class="text-sm font-bold text-slate-700 dark:text-slate-200">${esc(tr('kb.net'))}</span>
          <span class="text-base font-black tabular-nums mk-privacy-target ${r.net >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}">${esc(signedRupiah(r.net))}</span>
        </div>
      </div>`;
  }

  function categorySlide(r, en) {
    const rows = r.topCategories.map((c, i) => `
        <li class="mk-kb-rise" style="--i:${i + 3}">
          <div class="flex items-center gap-3">
            <span class="w-10 h-10 rounded-full bg-brand/10 text-brand dark:text-brand-ink text-base font-black flex items-center justify-center shrink-0" aria-hidden="true">${c.rank}</span>
            <span class="flex-1 min-w-0 truncate text-base font-bold text-slate-900 dark:text-white" title="${esc(c.category)}">${esc(c.category)}</span>
            <span class="shrink-0 text-base font-black tabular-nums text-slate-900 dark:text-white">${esc(formatPct(c.sharePct, en))}</span>
          </div>
          <div class="mk-kb-bar mt-2 ml-[3.25rem] h-2 rounded-full bg-slate-200 dark:bg-slate-800"><span class="bg-brand" style="--w:${Math.max(0, Math.min(1, c.sharePct / 100)).toFixed(3)}"></span></div>
          <p class="mt-1 ml-[3.25rem] text-xs font-semibold tabular-nums text-slate-600 dark:text-slate-400 mk-privacy-target">${esc(rupiah(c.amount))}</p>
        </li>`).join('');
    return `
      ${eyebrow('chart-pie-slice', tr('kb.cat_eyebrow'), 0)}
      <h3 class="mk-kb-rise mk-kb-heading text-2xl font-extrabold text-slate-900 dark:text-white" style="--i:1">${esc(tr('kb.cat_title'))}</h3>
      ${rows ? `<ol class="space-y-5 mt-1">${rows}</ol>` : `<p class="mk-kb-rise text-sm font-semibold text-slate-600 dark:text-slate-400" style="--i:2">${esc(tr('kb.cat_none'))}</p>`}`;
  }

  function peakSlide(r, en) {
    const peak = r.peakMonth;
    const big = r.biggestExpense;
    return `
      ${eyebrow('lightning', tr('kb.peak_eyebrow'), 0)}
      <div class="mk-kb-rise" style="--i:1">
        <p class="text-sm font-bold text-slate-600 dark:text-slate-300">${esc(tr('kb.peak_month'))}</p>
        <p class="mk-kb-heading mt-1 text-4xl font-extrabold capitalize text-slate-900 dark:text-white">${peak ? esc(monthName(peak.month, en)) : '—'}</p>
        ${peak ? `<p class="mt-1 text-sm font-semibold text-slate-700 dark:text-slate-200">${esc(tr('kb.peak_share', { pct: formatPct(peak.sharePct, en) }))} · <span class="tabular-nums mk-privacy-target">${esc(rupiah(peak.amount))}</span></p>` : ''}
      </div>
      <div class="mk-kb-rise pt-4 border-t border-slate-200 dark:border-slate-800" style="--i:2">
        <p class="text-sm font-bold text-slate-600 dark:text-slate-300">${esc(tr('kb.biggest'))}</p>
        <p class="mk-kb-heading mt-1 text-2xl font-extrabold text-slate-900 dark:text-white break-words">${big ? esc(big.category) : '—'}</p>
        ${big ? `<p class="mt-1 text-sm font-semibold text-slate-700 dark:text-slate-200"><span class="tabular-nums">${esc(shortDate(big.tanggal, en, true))}</span> · <span class="tabular-nums mk-privacy-target">${esc(rupiah(big.amount))}</span></p>` : ''}
      </div>`;
  }

  function noSpendSlide(r, en) {
    const ns = r.noSpend;
    return `
      ${eyebrow('calendar-check', tr('kb.nospend_eyebrow'), 0)}
      <p class="mk-kb-rise mk-kb-display text-slate-900 dark:text-white" style="--i:1">${esc(formatCount(ns.days, en))}</p>
      <p class="mk-kb-rise mk-kb-heading text-xl font-extrabold text-slate-900 dark:text-white" style="--i:2">${esc(tr('kb.nospend_title'))}</p>
      <p class="mk-kb-rise text-sm font-semibold text-slate-700 dark:text-slate-200" style="--i:3">${esc(tr('kb.nospend_sub', { total: formatCount(ns.trackedDays, en), date: shortDate(ns.since, en, false) }))}</p>
      <div class="mk-kb-rise mk-kb-bar mt-2 h-3 rounded-full bg-slate-200 dark:bg-slate-800" style="--i:4"><span class="bg-brand" style="--w:${(ns.trackedDays ? ns.days / ns.trackedDays : 0).toFixed(3)}"></span></div>`;
  }

  function wealthSlide(r, en) {
    const nw = r.netWorth;
    const goals = r.goalsReached;
    const shown = goals.slice(0, 5);
    const goalsHtml = goals.length
      ? `<p class="mk-kb-heading mt-1 text-4xl font-extrabold tabular-nums text-slate-900 dark:text-white">${esc(formatCount(goals.length, en))}</p>
         <ul class="mt-2 space-y-1.5">${shown.map((g) => `<li class="flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-200"><i class="ph ph-check-circle text-base text-emerald-700 dark:text-emerald-400 shrink-0" aria-hidden="true"></i><span class="min-w-0 truncate">${esc(g.name || '-')}</span></li>`).join('')}</ul>
         ${goals.length > shown.length ? `<p class="mt-1 text-xs font-semibold text-slate-600 dark:text-slate-400">${esc(tr('kb.goals_more', { n: goals.length - shown.length }))}</p>` : ''}`
      : `<p class="mt-1 text-sm font-semibold text-slate-600 dark:text-slate-400">${esc(tr('kb.goals_none'))}</p>`;
    return `
      ${eyebrow('trend-up', tr('kb.wealth_eyebrow'), 0)}
      ${nw ? `<div class="mk-kb-rise" style="--i:1">
        <p class="text-sm font-bold text-slate-600 dark:text-slate-300">${esc(tr('kb.networth'))}</p>
        <p class="mk-kb-heading mt-1 text-3xl font-extrabold tabular-nums mk-privacy-target ${nw.change >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}">${esc(signedRupiah(nw.change))}</p>
        ${nw.changePct !== null ? `<p class="mt-0.5 text-sm font-bold tabular-nums text-slate-700 dark:text-slate-200">${esc(signedPct(nw.changePct, en))}</p>` : ''}
        <p class="mt-1 text-xs font-semibold text-slate-600 dark:text-slate-400">${esc(tr('kb.networth_sub', { from: shortDate(nw.from, en, false), to: shortDate(nw.to, en, false) }))}</p>
      </div>` : ''}
      <div class="mk-kb-rise ${nw ? 'pt-4 border-t border-slate-200 dark:border-slate-800' : ''}" style="--i:2">
        <p class="text-sm font-bold text-slate-600 dark:text-slate-300">${esc(tr('kb.goals'))}</p>
        ${goalsHtml}
      </div>`;
  }

  function shareSlide() {
    return `
      ${eyebrow('export', tr('kb.share_eyebrow'), 0)}
      <h3 class="mk-kb-rise mk-kb-heading text-2xl font-extrabold text-slate-900 dark:text-white" style="--i:1">${esc(tr('kb.share_title'))}</h3>
      <div class="mk-kb-rise mk-kb-preview w-full max-w-[13.5rem] mx-auto rounded-2xl overflow-hidden bg-slate-900 border border-slate-200 dark:border-slate-700" style="--i:2">
        <img id="mkKbPreview" alt="${esc(tr('kb.share_preview'))}" class="w-full h-full object-cover">
      </div>
      <label class="mk-kb-rise flex items-start gap-3 min-h-11 p-3 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 cursor-pointer" style="--i:3">
        <input type="checkbox" id="mkKbHideAmounts" ${kb.hideAmounts ? 'checked' : ''} ${mkActionAttrs('kbSetHideAmounts', ['$checked'], 'change')}>
        <span class="min-w-0">
          <span class="block text-sm font-bold text-slate-900 dark:text-white">${esc(tr('kb.hide_amounts'))}</span>
          <span id="mkKbHideHint" class="block mt-0.5 text-xs font-semibold text-slate-600 dark:text-slate-400">${esc(tr(kb.hideAmounts ? 'kb.hide_amounts_on' : 'kb.hide_amounts_off'))}</span>
        </span>
      </label>
      <button type="button" id="mkKbShareBtn" ${mkActionAttrs('kbShareImage')} class="mk-kb-rise w-full min-h-12 px-4 rounded-2xl bg-brand hover:bg-brand-hover text-white text-sm font-bold flex items-center justify-center gap-2 transition-colors aria-disabled:opacity-60" style="--i:4">
        <i class="ph ph-download-simple text-lg" aria-hidden="true"></i><span>${esc(tr('kb.share_btn'))}</span>
      </button>
      <p id="mkKbShareStatus" class="min-h-4 text-xs font-semibold text-center text-slate-600 dark:text-slate-400" role="status" aria-live="polite"></p>`;
  }

  function emptySlide(r, en) {
    return `
      ${eyebrow('sparkle', tr('kb.intro_eyebrow'), 0)}
      <p class="mk-kb-rise mk-kb-display mk-kb-year text-slate-900 dark:text-white" style="--i:1">${esc(r.year)}</p>
      <h3 class="mk-kb-rise mk-kb-heading text-2xl font-extrabold text-slate-900 dark:text-white" style="--i:2">${esc(tr('kb.empty_title', { year: r.year }))}</h3>
      <p class="mk-kb-rise text-base font-semibold text-slate-700 dark:text-slate-200" style="--i:3">${esc(tr('kb.empty_body', { min: MIN_TX, n: formatCount(r.txCount, en) }))}</p>
      <p class="mk-kb-rise text-sm font-semibold text-slate-600 dark:text-slate-400" style="--i:4">${esc(tr('kb.empty_hint'))}</p>
      <button type="button" ${mkActionAttrs('closeKilasBalik|switchView', ['form-transaction'])} class="mk-kb-rise mt-2 w-full min-h-12 px-4 rounded-2xl bg-brand hover:bg-brand-hover text-white text-sm font-bold flex items-center justify-center gap-2 transition-colors" style="--i:5">
        <i class="ph ph-plus-circle text-lg" aria-hidden="true"></i><span>${esc(tr('kb.empty_cta'))}</span>
      </button>`;
  }

  function buildSlides(r, en) {
    if (!r.enough) return [{ label: tr('kb.empty_title', { year: r.year }), html: emptySlide(r, en) }];
    const slides = [
      { label: tr('kb.intro_eyebrow'), html: introSlide(r, en) },
      { label: tr('kb.flow_eyebrow'), html: flowSlide(r, en) },
      { label: tr('kb.cat_eyebrow'), html: categorySlide(r, en) },
      { label: tr('kb.peak_eyebrow'), html: peakSlide(r, en) }
    ];
    if (r.noSpend) slides.push({ label: tr('kb.nospend_eyebrow'), html: noSpendSlide(r, en) });
    if (r.netWorth || r.goalsReached.length) slides.push({ label: tr('kb.wealth_eyebrow'), html: wealthSlide(r, en) });
    slides.push({ label: tr('kb.share_eyebrow'), html: shareSlide() });
    return slides;
  }

  function renderSheet() {
    const en = isEnglish();
    const r = kb.recap;
    const slides = buildSlides(r, en);
    kb.count = slides.length;
    kb.index = 0;
    const options = kb.years.map((y) => `<option value="${esc(y)}" ${y === kb.year ? 'selected' : ''}>${esc(y)}</option>`).join('');
    const markup = `
      <header class="shrink-0 px-4 pt-3 pb-2 w-full max-w-3xl mx-auto">
        <div class="mk-kb-segs" aria-hidden="true">${slides.map((_, i) => `<span class="mk-kb-seg" data-kb-seg="${i}"><span></span></span>`).join('')}</div>
        <div class="mt-2 flex items-center gap-2">
          <h2 id="mkKbTitle" class="flex-1 min-w-0 truncate mk-kb-heading text-base font-extrabold text-slate-900 dark:text-white">${esc(tr('kb.sheet_label', { year: r.year }))}</h2>
          <select id="mkKbYear" aria-label="${esc(tr('kb.year_label'))}" ${mkActionAttrs('kbSetYear', ['$value'], 'change')} class="h-11 pl-3 pr-8 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-base sm:text-sm font-bold text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-brand/40">${options}</select>
          <button type="button" ${mkActionAttrs('closeKilasBalik')} aria-label="${esc(tr('kb.close'))}" title="${esc(tr('kb.close'))}" class="w-11 h-11 rounded-full bg-slate-200/70 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center hover:bg-slate-300/70 dark:hover:bg-slate-700 transition-colors shrink-0">
            <i class="ph ph-x text-lg" aria-hidden="true"></i>
          </button>
        </div>
      </header>
      <div class="mk-kb-track" tabindex="0" role="region" aria-roledescription="carousel" aria-label="${esc(tr('kb.sheet_label', { year: r.year }))}">
        ${slides.map((s, i) => `<section class="mk-kb-slide" role="group" aria-roledescription="slide" aria-label="${esc(tr('kb.slide_of', { n: i + 1, total: slides.length }) + ': ' + s.label)}" data-kb-slide="${i}"><div class="mk-kb-card">${s.html}</div></section>`).join('')}
      </div>
      <footer class="shrink-0 px-4 pt-1 pb-4 w-full max-w-md mx-auto flex items-center justify-between gap-3">
        <button type="button" id="mkKbPrev" ${mkActionAttrs('kbPrev')} aria-label="${esc(tr('kb.prev'))}" class="w-12 h-12 rounded-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 flex items-center justify-center hover:border-brand transition-colors aria-disabled:opacity-40">
          <i class="ph ph-caret-left text-xl" aria-hidden="true"></i>
        </button>
        <p id="mkKbCounter" class="text-sm font-bold tabular-nums text-slate-700 dark:text-slate-200" aria-hidden="true"></p>
        <button type="button" id="mkKbNext" ${mkActionAttrs('kbNext')} aria-label="${esc(tr('kb.next'))}" class="w-12 h-12 rounded-full bg-brand hover:bg-brand-hover text-white flex items-center justify-center transition-colors aria-disabled:opacity-40">
          <i class="ph ph-caret-right text-xl" aria-hidden="true"></i>
        </button>
      </footer>
      <p id="mkKbLive" class="sr-only" aria-live="polite"></p>`;
    renderHtml(kb.sheet, markup);
    kb.sheet.setAttribute('aria-labelledby', 'mkKbTitle');
    kb.track = kb.sheet.querySelector('.mk-kb-track');
    kb.track.scrollLeft = 0;
    kb.track.addEventListener('scroll', onTrackScroll, { passive: true });
    markSeen(0);
    setActive(0, false);
  }

  function markSeen(pos) {
    if (!kb.sheet) return;
    kb.sheet.querySelectorAll('[data-kb-slide]').forEach((el) => {
      const i = Number(el.getAttribute('data-kb-slide'));
      if (Math.abs(pos - i) < 0.8) el.classList.add('mk-kb-seen');
    });
  }

  function setActive(index, announce) {
    if (!kb.sheet) return;
    kb.index = index;
    kb.sheet.querySelectorAll('[data-kb-seg]').forEach((el) => {
      const i = Number(el.getAttribute('data-kb-seg'));
      el.classList.toggle('mk-kb-done', i < index);
      el.classList.toggle('mk-kb-active', i === index);
    });
    const prev = kb.sheet.querySelector('#mkKbPrev');
    const next = kb.sheet.querySelector('#mkKbNext');
    // aria-disabled, bukan disabled: tombol yang sedang terfokus tidak
    // boleh kehilangan fokus saat mencapai kartu pertama/terakhir.
    if (prev) prev.setAttribute('aria-disabled', String(index <= 0));
    if (next) next.setAttribute('aria-disabled', String(index >= kb.count - 1));
    const counter = kb.sheet.querySelector('#mkKbCounter');
    if (counter) counter.textContent = (index + 1) + ' / ' + kb.count;
    const slide = kb.sheet.querySelector('[data-kb-slide="' + index + '"]');
    if (announce && slide) {
      const live = kb.sheet.querySelector('#mkKbLive');
      if (live) live.textContent = slide.getAttribute('aria-label') || '';
    }
    if (slide && slide.querySelector('#mkKbPreview')) refreshPreview();
  }

  function onTrackScroll() {
    if (kb.raf) return;
    kb.raf = root.requestAnimationFrame(() => {
      kb.raf = 0;
      if (!kb.track) return;
      const w = kb.track.clientWidth || 1;
      const pos = kb.track.scrollLeft / w;
      markSeen(pos);
      const index = Math.max(0, Math.min(kb.count - 1, Math.round(pos)));
      if (index !== kb.index) setActive(index, true);
    });
  }

  function kbGo(index) {
    if (!kb.track) return;
    const target = Math.max(0, Math.min(kb.count - 1, Number(index) || 0));
    kb.track.scrollTo({ left: target * kb.track.clientWidth, behavior: reducedMotion() ? 'auto' : 'smooth' });
    if (reducedMotion()) {
      markSeen(target);
      setActive(target, true);
    }
  }
  function kbNext() { kbGo(kb.index + 1); }
  function kbPrev() { kbGo(kb.index - 1); }

  function focusables() {
    return Array.from(kb.sheet.querySelectorAll('button, select, input, [tabindex="0"]'))
      .filter((el) => el.offsetParent !== null || el === root.document.activeElement);
  }

  // Dipasang di document selama sheet terbuka: fokus yang jatuh ke
  // <body> (mis. elemen terfokus dihapus) tetap tidak lolos dari
  // Escape/panah/jebakan Tab.
  function onSheetKeydown(ev) {
    if (!kb.sheet) return;
    if (ev.key === 'Escape') { ev.preventDefault(); closeKilasBalik(); return; }
    if (ev.key === 'Tab') {
      const list = focusables();
      if (!list.length) return;
      const first = list[0];
      const last = list[list.length - 1];
      const active = root.document.activeElement;
      const inside = kb.sheet.contains(active) && active !== kb.sheet;
      if (!inside) { ev.preventDefault(); (ev.shiftKey ? last : first).focus(); }
      else if (ev.shiftKey && active === first) { ev.preventDefault(); last.focus(); }
      else if (!ev.shiftKey && active === last) { ev.preventDefault(); first.focus(); }
      return;
    }
    const tag = String((ev.target && ev.target.tagName) || '').toUpperCase();
    if (tag === 'SELECT' || tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (ev.key === 'ArrowRight' || ev.key === 'PageDown') { ev.preventDefault(); kbNext(); }
    else if (ev.key === 'ArrowLeft' || ev.key === 'PageUp') { ev.preventDefault(); kbPrev(); }
    else if (ev.key === 'Home') { ev.preventDefault(); kbGo(0); }
    else if (ev.key === 'End') { ev.preventDefault(); kbGo(kb.count - 1); }
  }

  function onResize() {
    if (!kb.track) return;
    kb.track.scrollTo({ left: kb.index * kb.track.clientWidth, behavior: 'auto' });
  }

  function mountSheet() {
    const doc = root.document;
    ensureStyle();
    const sheet = doc.createElement('div');
    sheet.id = SHEET_ID;
    sheet.className = 'mk-kb-sheet bg-slate-100 dark:bg-slate-950' + (reducedMotion() ? '' : ' mk-kb-enter');
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-modal', 'true');
    sheet.setAttribute('tabindex', '-1');
    doc.addEventListener('keydown', onSheetKeydown);
    doc.body.appendChild(sheet);
    doc.documentElement.classList.add('mk-kb-open');
    root.addEventListener('resize', onResize);
    kb.sheet = sheet;
  }

  function loadRecap(year) {
    const today = todayIso();
    const data = root.DB || {};
    const years = recapYearsWithData(data.transactions, today);
    const chosen = /^\d{4}$/.test(String(year || '')) ? String(year) : defaultRecapYear(today);
    kb.years = years.includes(chosen) ? years : [chosen].concat(years).sort().reverse();
    kb.year = chosen;
    kb.recap = computeKilasBalik({
      transactions: data.transactions,
      wallets: data.wallets,
      snapshots: data.snapshots,
      goals: data.goals,
      goalHistory: data.goalHistory,
      year: chosen,
      today
    });
  }

  function openKilasBalik(year) {
    const doc = root.document;
    if (!doc || !doc.body) return;
    try {
      loadRecap(year);
    } catch (err) {
      if (typeof root.showActionError === 'function') root.showActionError(err);
      return;
    }
    const firstOpen = !kb.sheet;
    if (firstOpen) {
      kb.opener = doc.activeElement;
      kb.hideAmounts = true;
      mountSheet();
    }
    renderSheet();
    if (firstOpen) kb.sheet.focus({ preventScroll: true });
  }

  function kbSetYear(year) {
    if (!kb.sheet) return;
    openKilasBalik(year);
    const sel = kb.sheet.querySelector('#mkKbYear');
    if (sel) sel.focus({ preventScroll: true });
  }

  function revokePreview() {
    if (kb.previewUrl && root.URL && typeof root.URL.revokeObjectURL === 'function') root.URL.revokeObjectURL(kb.previewUrl);
    kb.previewUrl = '';
  }

  function closeKilasBalik() {
    const doc = root.document;
    if (!kb.sheet) return;
    doc.removeEventListener('keydown', onSheetKeydown);
    root.removeEventListener('resize', onResize);
    kb.sheet.remove();
    doc.documentElement.classList.remove('mk-kb-open');
    revokePreview();
    kb.previewSeq += 1;
    kb.sheet = null;
    kb.track = null;
    const opener = kb.opener;
    kb.opener = null;
    if (opener && typeof opener.focus === 'function' && doc.contains(opener)) opener.focus({ preventScroll: true });
  }

  function currentShareModel() {
    return buildShareModel(kb.recap, { en: isEnglish(), hideAmounts: kb.hideAmounts });
  }

  async function refreshPreview() {
    const seq = ++kb.previewSeq;
    try {
      const canvas = await renderShareCanvas(currentShareModel());
      const blob = await canvasToBlob(canvas);
      if (seq !== kb.previewSeq || !kb.sheet) return;
      const img = kb.sheet.querySelector('#mkKbPreview');
      if (!img) return;
      revokePreview();
      kb.previewUrl = root.URL.createObjectURL(blob);
      img.src = kb.previewUrl;
    } catch (err) {
      if (root.console && root.console.warn) root.console.warn('[kilas-balik] pratinjau gagal:', err);
    }
  }

  function kbSetHideAmounts(checked) {
    kb.hideAmounts = Boolean(checked);
    const hint = kb.sheet && kb.sheet.querySelector('#mkKbHideHint');
    if (hint) hint.textContent = tr(kb.hideAmounts ? 'kb.hide_amounts_on' : 'kb.hide_amounts_off');
    refreshPreview();
  }

  async function kbShareImage() {
    if (!kb.sheet || kb.sharing) return;
    const btn = kb.sheet.querySelector('#mkKbShareBtn');
    const status = kb.sheet.querySelector('#mkKbShareStatus');
    kb.sharing = true;
    if (btn) { btn.setAttribute('aria-disabled', 'true'); btn.setAttribute('aria-busy', 'true'); }
    if (status) status.textContent = tr('kb.share_busy');
    try {
      const canvas = await renderShareCanvas(currentShareModel());
      const blob = await canvasToBlob(canvas);
      const name = 'Kilas_Balik_' + kb.recap.year + '.png';
      if (typeof root.saveOrShareFile !== 'function') throw new Error('saveOrShareFile tidak tersedia');
      await root.saveOrShareFile(blob, name, 'image/png');
      if (status) status.textContent = '';
    } catch (err) {
      if (root.console && root.console.error) root.console.error('[kilas-balik] gagal membuat gambar:', err);
      if (status) status.textContent = tr('kb.share_fail');
    } finally {
      kb.sharing = false;
      if (btn) { btn.removeAttribute('aria-disabled'); btn.removeAttribute('aria-busy'); }
    }
  }

  const api = {
    MIN_TX,
    defaultRecapYear,
    isTransferLikeTx,
    computeKilasBalik,
    recapYearsWithData,
    buildShareModel,
    compactRupiah,
    formatPct
  };
  root.KilasBalik = api;
  Object.assign(root, {
    openKilasBalik,
    closeKilasBalik,
    kbGo,
    kbNext,
    kbPrev,
    kbSetYear,
    kbSetHideAmounts,
    kbShareImage
  });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
