// @depends-on: ui-state.js, finance-analysis-core.js
/* global DB, Swal, callServer, refreshFromServer, formatRupiah, escapeHtmlJS, renderHtml, renderSelectOptions, formatNominalInputValue, parseFormattedNominal, bindNominalInputs, getSwalClass, showActionError, getPeriodLabel, localToday, t, mkActionAttrs, currentLang */
/* ============================================================
   AMPLOP RAMADAN & LEBARAN (v3.29) — template anggaran musiman,
   dimuat malas (tombol "Amplop Ramadan" di Budgeting; ringkasan
   progres lewat proxy berpagar di web/lazy-modules.js).

   - Tanggal 1 Ramadan / 1 Syawal = PERKIRAAN kalender Umm al-Qura
     (Intl islamic-umalqura); tanpa dukungan Intl jatuh ke kalender
     Islam tabular (bisa meleset 1–2 hari). Bisa diedit pengguna —
     sidang isbat yang menentukan.
   - Usulan amplop: budget tersimpan > belanja kategori yang sama di
     musim Ramadan lalu > angka bawaan. Zakat Fitrah = jiwa × tarif.
     THR hanya baris info pemasukan yang diharapkan, bukan anggaran.
   - Penulisan HANYA sesudah pengguna menekan Konfirmasi di layar
     tinjau: kategori yang belum ada (api_addCategory) lalu budget
     periode terpilih (api_saveBudget). Tidak ada transaksi dicatat.
   ============================================================ */
(function (root) {
  'use strict';

  const DAY_MS = 86400000;
  const LEBARAN_TAIL_DAYS = 7;
  const SEASON_KEY = 'mk_amplop_ramadan_v1';
  // Acuan BAZNAS RI 1447 H: Rp 50.000/jiwa. Daerah bisa berbeda;
  // pengguna diminta menyesuaikan. zakatSettings (langkah 5) hanya
  // memuat harga emas/perak, mode penghasilan, haul, dan maal —
  // belum ada tarif/jiwa fitrah, jadi angka ini yang dipakai.
  const FITRAH_DEFAULT_PER_JIWA = 50000;
  const FITRAH_MAX_JIWA = 50;
  const FITRAH_MAX_TARIF = 1000000;
  const AMPLOP_MAX_AMOUNT = 999999999999;
  const SUGGEST_ROUND = 50000;
  // Nama kategori sengaja tetap (tidak ikut bahasa UI): ringkasan
  // progres mengenali amplop dari nama ini. Daftar kunci yang sama
  // dipakai gerbang murah di web/lazy-modules.js (dikunci tes).
  const AMPLOP_DEFS = [
    { key: 'zakat_fitrah', category: 'Zakat Fitrah', icon: 'hand-coins', fallback: 0 },
    { key: 'mudik', category: 'Mudik', icon: 'bus', fallback: 1500000 },
    { key: 'baju', category: 'Baju Lebaran', icon: 't-shirt', fallback: 750000 },
    { key: 'angpao', category: 'Angpao/Salam Tempel', icon: 'money', fallback: 1000000 },
    { key: 'takjil', category: 'Takjil & Bukber', icon: 'bowl-food', fallback: 600000 },
    { key: 'hampers', category: 'Hampers/Parcel', icon: 'gift', fallback: 500000 }
  ];

  const pad2 = (n) => String(n).padStart(2, '0');
  const normKey = (v) => String(v || '').trim().toLocaleLowerCase();

  function coreLib() {
    if (root.FinanceAnalysisCore) return root.FinanceAnalysisCore;
    if (typeof module !== 'undefined' && module.exports && typeof require === 'function') {
      try { return require('./finance-analysis-core.js'); } catch (_) { return null; }
    }
    return null;
  }

  /* ---------------- Tanggal (aritmetika hari, bebas zona) ---------------- */
  function isoToDayNum(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '').slice(0, 10));
    if (!m) return NaN;
    const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    const back = new Date(ms);
    if (back.getUTCMonth() !== Number(m[2]) - 1 || back.getUTCDate() !== Number(m[3])) return NaN;
    return Math.round(ms / DAY_MS);
  }
  function dayNumToIso(n) {
    const d = new Date(n * DAY_MS);
    return String(d.getUTCFullYear()).padStart(4, '0') + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
  }
  function addDaysIso(iso, days) { return dayNumToIso(isoToDayNum(iso) + days); }
  function amplopTodayIso() {
    if (typeof localToday === 'function') return localToday();
    const d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  /* ---------------- Kalender Hijriah ---------------- */
  // Kalender Islam tabular (sipil, epoch 16 Juli 622 M = hari ke
  // -492148 dari 1 Jan 1970). Cadangan bila Intl tidak mengenal
  // islamic-umalqura, juga tebakan awal pencarian Umm al-Qura.
  const ISLAMIC_EPOCH_DAYNUM = -492148;
  function tabularHijriToDayNum(y, m, d) {
    return d + Math.ceil(29.5 * (m - 1)) + (y - 1) * 354 + Math.floor((3 + 11 * y) / 30) + ISLAMIC_EPOCH_DAYNUM - 1;
  }
  function tabularHijriFromDayNum(n) {
    const year = Math.floor((30 * (n - ISLAMIC_EPOCH_DAYNUM) + 10646) / 10631);
    const month = Math.min(12, Math.ceil((n - (29 + tabularHijriToDayNum(year, 1, 1))) / 29.5) + 1);
    const day = n - tabularHijriToDayNum(year, month, 1) + 1;
    return { year, month, day };
  }
  // Pembaca Umm al-Qura lewat Intl; null bila kalender itu tidak
  // didukung (ICU kecil, WebView lama) atau keluarannya tidak masuk
  // akal. Tanggal dibaca pada tengah hari UTC + timeZone UTC supaya
  // hasilnya sama di zona mana pun.
  function createUmmAlQuraReader(intlApi) {
    const I = intlApi === undefined ? (typeof Intl !== 'undefined' ? Intl : null) : intlApi;
    if (!I || typeof I.DateTimeFormat !== 'function') return null;
    try {
      const fmt = new I.DateTimeFormat('en-u-ca-islamic-umalqura', { day: 'numeric', month: 'numeric', year: 'numeric', timeZone: 'UTC' });
      const opts = typeof fmt.resolvedOptions === 'function' ? fmt.resolvedOptions() : {};
      if (opts.calendar !== 'islamic-umalqura' || typeof fmt.formatToParts !== 'function') return null;
      const read = (n) => {
        const parts = fmt.formatToParts(new Date(n * DAY_MS + DAY_MS / 2));
        const get = (type) => {
          const p = parts.find((x) => x.type === type);
          return p ? parseInt(String(p.value).replace(/\D/g, ''), 10) : NaN;
        };
        return { year: get('year'), month: get('month'), day: get('day') };
      };
      const probe = read(isoToDayNum('2027-02-08'));
      if (!(probe.year > 1400 && probe.month >= 1 && probe.month <= 12 && probe.day >= 1 && probe.day <= 30)) return null;
      return read;
    } catch (_) {
      return null;
    }
  }
  // Cari tanggal Masehi yang bulan Hijriahnya hMonth hari ke-1,
  // mulai dari tebakan tabular lalu melebar ±6 hari.
  function findHijriMonthStart(reader, hYear, hMonth) {
    const estimate = tabularHijriToDayNum(hYear, hMonth, 1);
    if (reader) {
      for (let i = 0; i <= 6; i += 1) {
        const deltas = i === 0 ? [0] : [-i, i];
        for (let k = 0; k < deltas.length; k += 1) {
          const h = reader(estimate + deltas[k]);
          if (h.year === hYear && h.month === hMonth && h.day === 1) return { dayNum: estimate + deltas[k], source: 'umalqura' };
        }
      }
    }
    return { dayNum: estimate, source: 'tabular' };
  }
  function seasonForHijriYear(hYear, reader) {
    const start = findHijriMonthStart(reader, hYear, 9);
    const syawal = findHijriMonthStart(reader, hYear, 10);
    return {
      hijriYear: hYear,
      ramadanStart: dayNumToIso(start.dayNum),
      syawalStart: dayNumToIso(syawal.dayNum),
      windowEnd: dayNumToIso(syawal.dayNum + LEBARAN_TAIL_DAYS),
      source: start.source === 'umalqura' && syawal.source === 'umalqura' ? 'umalqura' : 'tabular'
    };
  }
  // Musim Ramadan "berikutnya": yang rentangnya (1 Ramadan s.d.
  // Lebaran +7) belum lewat per hari ini — termasuk yang sedang
  // berjalan. options.reader / options.intl bisa disuntik (tes).
  function computeRamadanSeason(todayIso, options) {
    const opts = options || {};
    const reader = Object.prototype.hasOwnProperty.call(opts, 'reader') ? opts.reader : createUmmAlQuraReader(opts.intl);
    const todayN = isoToDayNum(todayIso);
    if (!Number.isFinite(todayN)) return null;
    const h = reader ? reader(todayN) : null;
    let hYear = h && Number.isFinite(h.year) ? h.year : tabularHijriFromDayNum(todayN).year;
    for (let attempt = 0; attempt < 3; attempt += 1, hYear += 1) {
      const season = seasonForHijriYear(hYear, reader);
      if (todayN <= isoToDayNum(season.windowEnd)) {
        season.inSeason = todayN >= isoToDayNum(season.ramadanStart);
        return season;
      }
    }
    return null;
  }
  // Tanggal hasil edit pengguna (disimpan saat konfirmasi) menang
  // atas perkiraan untuk tahun Hijriah yang sama.
  function validSeasonDates(start, syawal) {
    const a = isoToDayNum(start);
    const b = isoToDayNum(syawal);
    return Number.isFinite(a) && Number.isFinite(b) && b - a >= 28 && b - a <= 31;
  }
  function applySeasonOverride(season, saved) {
    if (!season || !saved || typeof saved !== 'object') return season;
    if (Number(saved.hijriYear) !== season.hijriYear || !validSeasonDates(saved.ramadanStart, saved.syawalStart)) return season;
    return Object.assign({}, season, {
      ramadanStart: saved.ramadanStart,
      syawalStart: saved.syawalStart,
      windowEnd: addDaysIso(saved.syawalStart, LEBARAN_TAIL_DAYS),
      source: 'user'
    });
  }
  function readSavedSeason() {
    try {
      const raw = root.localStorage ? root.localStorage.getItem(SEASON_KEY) : null;
      return raw ? JSON.parse(raw) : null;
    } catch (_) { return null; }
  }
  function writeSavedSeason(season) {
    try {
      if (root.localStorage) {
        root.localStorage.setItem(SEASON_KEY, JSON.stringify({
          hijriYear: season.hijriYear, ramadanStart: season.ramadanStart, syawalStart: season.syawalStart
        }));
      }
    } catch (_) { /* penyimpanan perangkat penuh: tanggal kembali ke perkiraan */ }
  }
  // Render ringkasan berulang di hari yang sama tidak menghitung ulang
  // kalender (Intl formatter + pencarian hari ke-1).
  let seasonMemo = { key: '', value: null };
  function currentSeason(todayIso) {
    const saved = readSavedSeason();
    const key = todayIso + '|' + JSON.stringify(saved || null);
    if (seasonMemo.key !== key) {
      const season = applySeasonOverride(computeRamadanSeason(todayIso), saved);
      if (season) season.inSeason = isoToDayNum(todayIso) >= isoToDayNum(season.ramadanStart);
      seasonMemo = { key, value: season };
    }
    return seasonMemo.value ? Object.assign({}, seasonMemo.value) : null;
  }

  /* ---------------- Periode budget ---------------- */
  // Sama persis dengan cycleFor di web/supabase-core.js.
  function periodForDate(iso, payrollDay) {
    const pd = Number(payrollDay) || 1;
    const p = String(iso).slice(0, 10).split('-').map(Number);
    let y = p[0];
    let m = p[1];
    if (pd > 1 && p[2] >= pd) { m += 1; if (m > 12) { m = 1; y += 1; } }
    return y + '-' + pad2(m);
  }
  function seasonPeriods(season, payrollDay) {
    const first = periodForDate(season.ramadanStart, payrollDay);
    const last = periodForDate(season.windowEnd, payrollDay);
    const out = [];
    let [y, m] = first.split('-').map(Number);
    for (let guard = 0; guard < 4; guard += 1) {
      const p = y + '-' + pad2(m);
      out.push(p);
      if (p >= last) break;
      m += 1;
      if (m > 12) { m = 1; y += 1; }
    }
    return out;
  }
  // Bawaan: periode yang memuat malam takbiran (H-1 Lebaran) —
  // zakat fitrah, mudik, baju, dan angpao menumpuk di ujung Ramadan.
  function defaultSeasonPeriod(season, payrollDay) {
    return periodForDate(addDaysIso(season.syawalStart, -1), payrollDay);
  }

  /* ---------------- Kalkulasi amplop ---------------- */
  function computeZakatFitrah(jiwa, tarif) {
    const j = Number(jiwa);
    const r = Number(tarif);
    if (!Number.isInteger(j) || j < 1 || j > FITRAH_MAX_JIWA) return { ok: false, reason: 'jiwa', total: 0 };
    if (!Number.isFinite(r) || Math.round(r) < 1 || r > FITRAH_MAX_TARIF) return { ok: false, reason: 'tarif', total: 0 };
    return { ok: true, jiwa: j, tarif: Math.round(r), total: j * Math.round(r) };
  }
  function roundUpSuggestion(amount) {
    const n = Number(amount) || 0;
    return n > 0 ? Math.ceil(n / SUGGEST_ROUND) * SUGGEST_ROUND : 0;
  }
  function isBudgetableSpend(tx, wallets) {
    if (!tx || tx.tipe !== 'Pengeluaran') return false;
    const lib = coreLib();
    if (lib && typeof lib.isNonFlowCategory === 'function' && lib.isNonFlowCategory(tx.kategori)) return false;
    if (lib && typeof lib.isIdrTx === 'function') return lib.isIdrTx(tx, wallets || []);
    return String(tx.currency || 'IDR').toUpperCase() === 'IDR';
  }
  function sumCategorySpend(transactions, wallets, categoryKey, fromIso, toIso) {
    let total = 0;
    (Array.isArray(transactions) ? transactions : []).forEach((tx) => {
      const d = String((tx && tx.tanggal) || '').slice(0, 10);
      if (d < fromIso || d > toIso || normKey(tx.kategori) !== categoryKey || !isBudgetableSpend(tx, wallets)) return;
      total += Number(tx.nominal) || 0;
    });
    return Math.round(total);
  }
  // THR musim lalu (pemasukan berlabel THR / tunjangan hari raya)
  // sebagai isian awal baris info — bukan anggaran.
  function lastThrIncome(transactions, wallets, prevSeason) {
    if (!prevSeason) return 0;
    const from = addDaysIso(prevSeason.ramadanStart, -30);
    const to = prevSeason.windowEnd;
    const lib = coreLib();
    let total = 0;
    (Array.isArray(transactions) ? transactions : []).forEach((tx) => {
      if (!tx || tx.tipe !== 'Pemasukan') return;
      const d = String(tx.tanggal || '').slice(0, 10);
      if (d < from || d > to) return;
      if (!/\bthr\b|tunjangan hari raya/i.test(String(tx.kategori || '') + ' ' + String(tx.keterangan || ''))) return;
      if (lib && typeof lib.isIdrTx === 'function' && !lib.isIdrTx(tx, wallets || [])) return;
      total += Number(tx.nominal) || 0;
    });
    return Math.round(total);
  }
  // Satu cara mencari budget (kategori, periode) — dipakai usulan,
  // rencana tulis, dan simpan, supaya label tinjau = baris yang ditulis.
  function findPeriodBudget(budgets, kategori, period) {
    const key = normKey(kategori);
    return (Array.isArray(budgets) ? budgets : [])
      .find((b) => b && normKey(b.kategori) === key && String(b.bulan).slice(0, 7) === period) || null;
  }
  // Usulan per amplop untuk periode target. Prioritas nominal:
  // budget periode itu (sudah ada) > belanja musim lalu > bawaan.
  function buildAmplopSuggestions(input) {
    const opts = input || {};
    const categories = (opts.categories && Array.isArray(opts.categories.pengeluaran)) ? opts.categories.pengeluaran : [];
    return AMPLOP_DEFS.map((def) => {
      const key = normKey(def.category);
      const existingCategory = categories.find((c) => normKey(c) === key) || '';
      const budget = findPeriodBudget(opts.budgets, def.category, opts.period);
      const lastYear = opts.previousSeason
        ? sumCategorySpend(opts.transactions, opts.wallets, key, opts.previousSeason.ramadanStart, opts.previousSeason.windowEnd)
        : 0;
      let amount = def.fallback;
      let source = 'default';
      if (budget && Number(budget.jumlah) > 0) { amount = Math.round(Number(budget.jumlah)); source = 'budget'; }
      else if (lastYear > 0) { amount = roundUpSuggestion(lastYear); source = 'last_year'; }
      return {
        key: def.key, icon: def.icon,
        category: existingCategory || def.category,
        categoryExists: Boolean(existingCategory),
        budgetAmount: budget ? Math.round(Number(budget.jumlah) || 0) : null,
        period: opts.period,
        lastYear, amount, suggested: amount, source
      };
    });
  }
  // Periode target berganti (pemilih periode / tanggal diubah):
  // budget lama, sumber, dan nominal usulan dihitung ulang untuk
  // periode BARU. Nominal yang sudah diketik pengguna (berbeda dari
  // usulan sebelumnya) dipertahankan; centang ikut dipertahankan.
  function rebaseAmplopRows(rows, fresh) {
    const byKey = new Map((Array.isArray(rows) ? rows : []).map((r) => [r.key, r]));
    return (Array.isArray(fresh) ? fresh : []).map((f) => {
      const old = byKey.get(f.key);
      const edited = Boolean(old) && Math.round(Number(old.amount)) !== Math.round(Number(old.suggested));
      return Object.assign({}, f, {
        checked: old ? old.checked !== false : true,
        amount: edited ? old.amount : f.amount,
        edited
      });
    });
  }
  // Rencana tulis dari pilihan pengguna: kategori yang perlu dibuat
  // + budget baru/diperbarui. Nilai lama, versi, dan amplop kategori
  // yang sama di periode musim lain dibaca dari ctx.budgets untuk
  // periode yang BENAR-BENAR ditulis — bukan dari baris usulan.
  // Tidak ada efek samping.
  function buildAmplopPlan(rows, period, ctx) {
    const c = ctx || {};
    const categories = c.categories && Array.isArray(c.categories.pengeluaran) ? c.categories.pengeluaran : null;
    const others = (Array.isArray(c.periods) ? c.periods : []).filter((p) => p !== period);
    const items = [];
    (Array.isArray(rows) ? rows : []).forEach((row) => {
      if (!row || !row.checked) return;
      const amount = Math.round(Number(row.amount));
      if (!Number.isFinite(amount) || amount <= 0 || amount > AMPLOP_MAX_AMOUNT) return;
      const current = findPeriodBudget(c.budgets, row.category, period);
      items.push({
        key: row.key, category: row.category, amount,
        createCategory: categories ? !categories.some((x) => normKey(x) === normKey(row.category)) : !row.categoryExists,
        previousAmount: current ? Math.round(Number(current.jumlah) || 0) : null,
        previousVersion: current && current.version !== undefined ? current.version : null,
        base: current ? Object.assign({}, current) : null,
        otherPeriods: others
          .map((p) => ({ period: p, budget: findPeriodBudget(c.budgets, row.category, p) }))
          .filter((x) => x.budget && Number(x.budget.jumlah) > 0)
          .map((x) => ({ period: x.period, amount: Math.round(Number(x.budget.jumlah)) }))
      });
    });
    return { period, items, total: items.reduce((s, it) => s + it.amount, 0) };
  }
  // Sesaat sebelum tulis: budget periode itu harus masih sama dengan
  // yang ditampilkan di layar tinjau (ada/tidak + nominal).
  function planItemStillMatches(item, budgets, period) {
    const live = findPeriodBudget(budgets, item.category, period);
    return (live ? Math.round(Number(live.jumlah) || 0) : null) === item.previousAmount;
  }
  // Ringkasan progres musim: amplop = budget kategori amplop di
  // periode yang menyentuh rentang musim; terpakai = belanja kategori
  // itu dari awal periode budget-nya (atau 1 Ramadan bila lebih awal)
  // s.d. Lebaran +7 — beli tiket mudik di awal periode tetap
  // terhitung amplop mudik.
  function computeAmplopProgress(input) {
    const opts = input || {};
    const season = opts.season;
    const todayN = isoToDayNum(opts.todayIso);
    if (!season || !Number.isFinite(todayN)) return null;
    const active = todayN >= isoToDayNum(season.ramadanStart) && todayN <= isoToDayNum(season.windowEnd);
    const periods = seasonPeriods(season, opts.payrollDay);
    const lib = coreLib();
    const rangeOf = (p) => (lib && typeof lib.getPeriodRange === 'function') ? lib.getPeriodRange(p, opts.payrollDay) : { start: p + '-01', end: p + '-31' };
    const budgets = Array.isArray(opts.budgets) ? opts.budgets : [];
    const rows = [];
    AMPLOP_DEFS.forEach((def) => {
      const key = normKey(def.category);
      const matched = budgets.filter((b) => normKey(b.kategori) === key && periods.indexOf(String(b.bulan).slice(0, 7)) !== -1);
      const amplop = Math.round(matched.reduce((s, b) => s + (Number(b.jumlah) || 0), 0));
      if (!(amplop > 0)) return;
      const starts = matched.map((b) => rangeOf(String(b.bulan).slice(0, 7)).start);
      const from = starts.concat([season.ramadanStart]).sort()[0];
      const used = sumCategorySpend(opts.transactions, opts.wallets, key, from, season.windowEnd);
      rows.push({
        key: def.key, icon: def.icon, category: matched[0].kategori, amplop, used,
        from, percent: amplop > 0 ? (used / amplop) * 100 : 0, over: used > amplop
      });
    });
    return {
      active, season, periods, rows,
      totalAmplop: rows.reduce((s, r) => s + r.amplop, 0),
      totalUsed: rows.reduce((s, r) => s + r.used, 0),
      ramadanDay: todayN - isoToDayNum(season.ramadanStart) + 1,
      lebaranDay: todayN - isoToDayNum(season.syawalStart)
    };
  }

  /* ================= UI ================= */
  const fmtRp = (v) => formatRupiah(v).replace(',00', '');
  function uiLocale() { return (typeof currentLang !== 'undefined' && currentLang === 'en') ? 'en-US' : 'id-ID'; }
  function formatDay(iso, withYear) {
    const n = isoToDayNum(iso);
    if (!Number.isFinite(n)) return '';
    const d = new Date(n * DAY_MS);
    const opts = { day: 'numeric', month: 'short', timeZone: 'UTC' };
    if (withYear) opts.year = 'numeric';
    return new Intl.DateTimeFormat(uiLocale(), opts).format(d);
  }
  function periodLabel(p) {
    return typeof getPeriodLabel === 'function' ? getPeriodLabel(p, DB.payrollDay) : p;
  }
  function byId(id) { return document.getElementById(id); }

  let sheet = null; // draft sheet yang sedang terbuka
  // Kolom nominal sebaris dengan label: BUKAN .swal2-input — gaya
  // global itu memaksa width:100% !important sehingga label terjepit
  // satu huruf per baris di 390px. 16px supaya iOS tidak auto-zoom.
  const ROW_INPUT_CLS = 'w-[7.5rem] shrink-0 min-h-12 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-950 text-base font-semibold text-right text-slate-900 dark:text-white tabular-nums placeholder:text-slate-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand focus:border-brand';

  function buildDraft(season) {
    const today = amplopTodayIso();
    const reader = createUmmAlQuraReader();
    const prevSeason = seasonForHijriYear(season.hijriYear - 1, reader);
    const period = defaultSeasonPeriod(season, DB.payrollDay);
    const rows = buildAmplopSuggestions({
      categories: DB.categories, budgets: DB.budgets, transactions: DB.transactions,
      wallets: DB.wallets, period, previousSeason: prevSeason
    }).map((r) => Object.assign(r, { checked: true }));
    return {
      today, season, period, rowsPeriod: period, rows, prevSeason,
      jiwa: 1, tarif: FITRAH_DEFAULT_PER_JIWA,
      thr: lastThrIncome(DB.transactions, DB.wallets, prevSeason)
    };
  }
  function planContext() {
    return { budgets: DB.budgets, categories: DB.categories, periods: seasonPeriods(sheet.season, DB.payrollDay) };
  }
  // Baris usulan dihitung ulang untuk sheet.period; kolom yang belum
  // diubah pengguna + teks petunjuk ikut diperbarui di DOM.
  function rebaseSheetRows() {
    const fresh = buildAmplopSuggestions({
      categories: DB.categories, budgets: DB.budgets, transactions: DB.transactions,
      wallets: DB.wallets, period: sheet.period, previousSeason: sheet.prevSeason
    });
    sheet.rows = rebaseAmplopRows(sheet.rows, fresh);
    sheet.rowsPeriod = sheet.period;
    sheet.rows.forEach((row) => {
      const hint = byId('amplopHint-' + row.key);
      if (hint) hint.textContent = rowHintText(row);
      if (row.key === 'zakat_fitrah' || row.edited) return;
      const el = byId('amplopAmt-' + row.key);
      if (el) el.value = formatNominalInputValue(row.amount);
    });
  }

  function rowHintText(row) {
    if (row.key === 'zakat_fitrah') {
      if (row.budgetAmount) return t('amplop.hint_budget').replace('{amount}', fmtRp(row.budgetAmount));
      return t('amplop.fitrah_hint').replace('{rate}', fmtRp(FITRAH_DEFAULT_PER_JIWA));
    }
    if (row.source === 'budget') return t('amplop.hint_budget').replace('{amount}', fmtRp(row.budgetAmount));
    if (row.source === 'last_year') return t('amplop.hint_last_year').replace('{amount}', fmtRp(row.lastYear));
    return t('amplop.hint_default');
  }

  function sheetRowHtml(row) {
    const id = escapeHtmlJS(row.key);
    const sync = (on) => mkActionAttrs('amplopSheetSync', undefined, on);
    const isZakat = row.key === 'zakat_fitrah';
    const amountCell = isZakat
      ? `<p id="amplopAmt-${id}" class="shrink-0 text-sm font-black tabular-nums text-slate-800 dark:text-white text-right min-w-[6.5rem]" aria-live="polite"></p>`
      : `<input id="amplopAmt-${id}" type="text" inputmode="numeric" autocomplete="off" value="${escapeHtmlJS(formatNominalInputValue(row.amount))}" aria-label="${escapeHtmlJS(t('amplop.amount_aria').replace('{name}', row.category))}" class="${ROW_INPUT_CLS}" ${sync('input')}>`;
    const fitrah = isZakat ? `
        <div class="mt-2 grid grid-cols-2 gap-2">
          <label class="block">
            <span class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">${escapeHtmlJS(t('amplop.fitrah_jiwa'))}</span>
            <input id="amplopFitrahJiwa" type="number" inputmode="numeric" min="1" max="${FITRAH_MAX_JIWA}" step="1" value="${sheet.jiwa}" class="swal2-input tabular-nums" style="margin:0;width:100%;min-height:2.75rem;font-size:1rem" ${sync('input')}>
          </label>
          <label class="block">
            <span class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">${escapeHtmlJS(t('amplop.fitrah_rate'))}</span>
            <input id="amplopFitrahTarif" type="text" inputmode="numeric" value="${escapeHtmlJS(formatNominalInputValue(sheet.tarif))}" class="swal2-input tabular-nums" style="margin:0;width:100%;min-height:2.75rem;font-size:1rem" ${sync('input')}>
          </label>
        </div>
        <p class="mt-1.5 text-xs text-amber-800 dark:text-amber-300">${escapeHtmlJS(t('amplop.fitrah_baznas'))}</p>` : '';
    return `
      <li class="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3">
        <div class="flex items-center justify-between gap-2">
          <label for="amplopChk-${id}" class="flex items-center gap-2.5 min-h-11 min-w-0 flex-1 cursor-pointer">
            <input id="amplopChk-${id}" type="checkbox" data-amplop-key="${id}" class="w-5 h-5 rounded accent-brand shrink-0"${row.checked ? ' checked' : ''} ${sync('change')}>
            <span class="hidden sm:flex w-9 h-9 rounded-xl bg-brand/10 text-brand dark:text-brand-ink items-center justify-center shrink-0"><i class="ph ph-${escapeHtmlJS(row.icon)} text-lg" aria-hidden="true"></i></span>
            <span class="min-w-0">
              <span class="block text-sm font-bold text-slate-800 dark:text-white leading-tight">${escapeHtmlJS(row.category).replace(/\//g, '/<wbr>')}</span>
              <span id="amplopHint-${id}" class="block text-xs text-slate-500 dark:text-slate-400 leading-snug">${escapeHtmlJS(rowHintText(row))}</span>
            </span>
          </label>
          ${amountCell}
        </div>${fitrah}
      </li>`;
  }

  function seasonSourceText(season) {
    if (season.source === 'user') return t('amplop.src_user');
    return season.source === 'umalqura' ? t('amplop.src_umalqura') : t('amplop.src_tabular');
  }

  function sheetHtml() {
    const s = sheet;
    const sync = (on) => mkActionAttrs('amplopSheetSync', undefined, on);
    const dateInput = (id, label, value) => `
      <label class="block min-w-0">
        <span class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">${escapeHtmlJS(label)}</span>
        <input id="${id}" type="date" value="${escapeHtmlJS(value)}" class="swal2-input tabular-nums" style="margin:0;width:100%;min-height:2.75rem;font-size:1rem" ${sync('change')}>
      </label>`;
    return `
      <div class="text-left space-y-4">
        <section class="rounded-2xl border border-brand/20 bg-brand/5 dark:bg-brand/10 p-3" aria-labelledby="amplopSeasonTitle">
          <p id="amplopSeasonTitle" class="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
            <i class="ph ph-moon text-base text-brand dark:text-brand-ink" aria-hidden="true"></i>${escapeHtmlJS(t('amplop.season_title').replace('{year}', String(s.season.hijriYear)))}
          </p>
          <div class="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-2">
            ${dateInput('amplopRamadanStart', t('amplop.date_ramadan'), s.season.ramadanStart)}
            ${dateInput('amplopSyawalStart', t('amplop.date_syawal'), s.season.syawalStart)}
          </div>
          <p class="mt-2 text-xs text-slate-600 dark:text-slate-300"><strong>${escapeHtmlJS(t('amplop.estimate_label'))}</strong> · ${escapeHtmlJS(seasonSourceText(s.season))}</p>
        </section>
        <label class="block">
          <span class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">${escapeHtmlJS(t('amplop.period_label'))}</span>
          <select id="amplopPeriod" class="swal2-input" style="margin:0;width:100%;min-height:2.75rem;font-size:1rem" ${sync('change')}></select>
        </label>
        <ul class="space-y-2" aria-label="${escapeHtmlJS(t('amplop.list_aria'))}">
          ${s.rows.map(sheetRowHtml).join('')}
        </ul>
        <div class="rounded-2xl border border-dashed border-emerald-300 dark:border-emerald-500/40 bg-emerald-50 dark:bg-emerald-500/10 p-3">
          <div class="flex items-center justify-between gap-2">
            <label for="amplopThr" class="flex items-center gap-2.5 min-w-0 flex-1">
              <span class="hidden sm:flex w-9 h-9 rounded-xl bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 items-center justify-center shrink-0"><i class="ph ph-coins text-lg" aria-hidden="true"></i></span>
              <span class="min-w-0">
                <span class="block text-sm font-bold text-slate-800 dark:text-white leading-tight">${escapeHtmlJS(t('amplop.thr_title'))}</span>
                <span class="block text-xs text-emerald-800 dark:text-emerald-300 leading-snug">${escapeHtmlJS(t('amplop.thr_note'))}</span>
              </span>
            </label>
            <input id="amplopThr" type="text" inputmode="numeric" autocomplete="off" value="${escapeHtmlJS(s.thr > 0 ? formatNominalInputValue(s.thr) : '')}" placeholder="0" class="${ROW_INPUT_CLS}" ${sync('input')}>
          </div>
        </div>
        <div class="rounded-2xl bg-slate-50 dark:bg-slate-800/60 p-3">
          <p class="flex items-baseline justify-between gap-2 text-sm"><span class="font-semibold text-slate-700 dark:text-slate-200">${escapeHtmlJS(t('amplop.total'))}</span><strong id="amplopTotal" class="tabular-nums text-slate-900 dark:text-white"></strong></p>
          <p id="amplopThrCompare" class="mt-1 text-xs text-slate-600 dark:text-slate-300 tabular-nums" aria-live="polite"></p>
        </div>
        <p class="text-xs text-slate-600 dark:text-slate-300 flex gap-1.5"><i class="ph ph-info shrink-0 mt-0.5" aria-hidden="true"></i><span>${escapeHtmlJS(t('amplop.no_auto_tx'))}</span></p>
      </div>`;
  }

  function fillPeriodOptions() {
    const select = byId('amplopPeriod');
    if (!select) return;
    const periods = seasonPeriods(sheet.season, DB.payrollDay);
    if (periods.indexOf(sheet.period) === -1) sheet.period = defaultSeasonPeriod(sheet.season, DB.payrollDay);
    const items = periods.map((p) => ({ value: p, label: periodLabel(p) }));
    if (typeof renderSelectOptions === 'function') renderSelectOptions(select, items, null, sheet.period);
    select.value = sheet.period;
  }

  // Baca isian sheet ke draft + perbarui angka turunan. Input yang
  // sedang diketik tidak digambar ulang (fokus/kursor tetap).
  function amplopSheetSync() {
    if (!sheet) return;
    const startEl = byId('amplopRamadanStart');
    const syawalEl = byId('amplopSyawalStart');
    if (startEl && syawalEl && validSeasonDates(startEl.value, syawalEl.value)
      && (startEl.value !== sheet.season.ramadanStart || syawalEl.value !== sheet.season.syawalStart)) {
      sheet.season = Object.assign({}, sheet.season, {
        ramadanStart: startEl.value, syawalStart: syawalEl.value,
        windowEnd: addDaysIso(syawalEl.value, LEBARAN_TAIL_DAYS), source: 'user'
      });
      fillPeriodOptions();
    }
    // Isian pengguna dibaca dulu (nominal yang sudah diketik tetap
    // milik pengguna), baru periode dicek: ganti periode — lewat
    // pemilih maupun reset karena tanggal — menghitung ulang usulan.
    sheet.rows.forEach((row) => {
      const chk = byId('amplopChk-' + row.key);
      if (chk) row.checked = Boolean(chk.checked);
      if (row.key === 'zakat_fitrah') return;
      const el = byId('amplopAmt-' + row.key);
      if (el) {
        const v = Math.round(parseFormattedNominal(el.value));
        row.amount = Number.isFinite(v) ? v : 0;
      }
    });
    const periodEl = byId('amplopPeriod');
    if (periodEl && periodEl.value) sheet.period = periodEl.value;
    if (sheet.period !== sheet.rowsPeriod) rebaseSheetRows();
    const jiwaEl = byId('amplopFitrahJiwa');
    const tarifEl = byId('amplopFitrahTarif');
    if (jiwaEl) sheet.jiwa = Number(jiwaEl.value);
    if (tarifEl) sheet.tarif = Math.round(parseFormattedNominal(tarifEl.value));
    const fitrah = computeZakatFitrah(sheet.jiwa, sheet.tarif);
    const zakatRow = sheet.rows.find((row) => row.key === 'zakat_fitrah');
    if (zakatRow) {
      zakatRow.amount = fitrah.ok ? fitrah.total : 0;
      const out = byId('amplopAmt-' + zakatRow.key);
      if (out) out.textContent = fitrah.ok ? fmtRp(fitrah.total) : '—';
    }
    const thrEl = byId('amplopThr');
    if (thrEl) {
      const v = Math.round(parseFormattedNominal(thrEl.value));
      sheet.thr = Number.isFinite(v) && v > 0 ? v : 0;
    }
    const total = buildAmplopPlan(sheet.rows, sheet.period, planContext()).total;
    const totalEl = byId('amplopTotal');
    if (totalEl) totalEl.textContent = fmtRp(total);
    const cmpEl = byId('amplopThrCompare');
    if (cmpEl) {
      cmpEl.textContent = !sheet.thr ? t('amplop.thr_empty')
        : (total <= sheet.thr
          ? t('amplop.thr_covered').replace('{left}', fmtRp(sheet.thr - total))
          : t('amplop.thr_short').replace('{short}', fmtRp(total - sheet.thr)));
    }
  }

  function readSheetForReview() {
    amplopSheetSync();
    const startEl = byId('amplopRamadanStart');
    const syawalEl = byId('amplopSyawalStart');
    if (!startEl || !syawalEl || !validSeasonDates(startEl.value, syawalEl.value)) {
      Swal.showValidationMessage(t('amplop.invalid_dates'));
      return false;
    }
    const fitrahRow = sheet.rows.find((r) => r.key === 'zakat_fitrah');
    if (fitrahRow && fitrahRow.checked && !computeZakatFitrah(sheet.jiwa, sheet.tarif).ok) {
      Swal.showValidationMessage(t('amplop.invalid_fitrah'));
      return false;
    }
    const plan = buildAmplopPlan(sheet.rows, sheet.period, planContext());
    if (!plan.items.length) {
      Swal.showValidationMessage(t('amplop.nothing_selected'));
      return false;
    }
    return plan;
  }

  function reviewHtml(plan) {
    const newCats = plan.items.filter((it) => it.createCategory);
    const list = plan.items.map((it) => {
      const change = it.previousAmount !== null
        ? t('amplop.review_update').replace('{old}', fmtRp(it.previousAmount)).replace('{new}', fmtRp(it.amount))
        : t('amplop.review_new').replace('{amount}', fmtRp(it.amount));
      const other = it.otherPeriods.length
        ? `<span class="block mt-0.5 text-xs font-normal text-amber-800 dark:text-amber-300">${escapeHtmlJS(t('amplop.review_other_period')
          .replace('{list}', it.otherPeriods.map((o) => periodLabel(o.period) + ' (' + fmtRp(o.amount) + ')').join(', ')))}</span>`
        : '';
      return `<li class="flex items-start justify-between gap-3 py-2"><span class="min-w-0 font-semibold text-slate-800 dark:text-white break-words">${escapeHtmlJS(it.category)}${other}</span><span class="shrink-0 text-right tabular-nums text-slate-700 dark:text-slate-200">${escapeHtmlJS(change)}</span></li>`;
    }).join('');
    return `
      <div class="text-left text-sm space-y-3">
        <p class="text-slate-700 dark:text-slate-200">${escapeHtmlJS(t('amplop.review_period').replace('{period}', periodLabel(plan.period)))}</p>
        <ul class="divide-y divide-slate-100 dark:divide-slate-800">${list}</ul>
        <p class="flex justify-between gap-2 font-bold text-slate-900 dark:text-white"><span>${escapeHtmlJS(t('amplop.total'))}</span><span class="tabular-nums">${escapeHtmlJS(fmtRp(plan.total))}</span></p>
        ${newCats.length ? `<p class="text-xs text-slate-600 dark:text-slate-300">${escapeHtmlJS(t('amplop.review_new_categories').replace('{list}', newCats.map((it) => it.category).join(', ')))}</p>` : ''}
        <p class="text-xs text-slate-600 dark:text-slate-300">${escapeHtmlJS(t('amplop.no_auto_tx'))}</p>
      </div>`;
  }

  // Versi + snapshot dari layar tinjau (bukan baris terkini): bila
  // budget itu berubah di server sesudah ditinjau, simpan berakhir di
  // dialog konflik, bukan menimpa diam-diam. Item "baru" dikirim
  // versi 0: save_budget_checked meng-insert bila baris belum ada,
  // dan mengembalikan konflik bila perangkat lain sudah membuatnya
  // (version selalu >= 1) — bukan fetch-first lalu menimpa.
  async function saveBudgetChecked(item, period) {
    try {
      return await callServer('api_saveBudget', item.category, period, item.amount,
        item.base ? item.previousVersion : 0, item.base ? Object.assign({}, item.base) : undefined);
    } catch (e) {
      const sc = root.__mkFeat && root.__mkFeat.syncConflict;
      if (!sc) throw e;
      const r = await sc.handleOnlineConflict(e, callServer, refreshFromServer);
      if (!r.handled) throw e;
      return r.result;
    }
  }

  async function applyAmplopPlan(plan, season) {
    // showLoading langsung, bukan lewat didOpen: simpan yang cepat
    // (demo/antrean offline) bisa selesai sebelum didOpen jalan, lalu
    // spinner menempel di dialog sukses dan tombol OK-nya hilang.
    Swal.fire({ title: t('amplop.saving'), allowOutsideClick: false, showConfirmButton: false, customClass: { popup: getSwalClass() } });
    Swal.showLoading();
    const payload = {};
    let queued = false;
    let failure = null;
    for (const item of plan.items) {
      if (!planItemStillMatches(item, DB.budgets, plan.period)) {
        const changed = new Error(t('amplop.changed_since_review'));
        changed.userMessage = t('amplop.changed_since_review').replace('{name}', item.category);
        failure = changed;
        break;
      }
      try {
        if (item.createCategory) {
          const res = await callServer('api_addCategory', 'pengeluaran', item.category);
          if (res && res.categories) { payload.categories = res.categories; DB.categories = res.categories; }
          else {
            queued = queued || Boolean(res && res._offlineQueued);
            const list = (DB.categories && Array.isArray(DB.categories.pengeluaran)) ? DB.categories.pengeluaran : null;
            if (list && !list.some((c) => normKey(c) === normKey(item.category))) list.push(item.category);
          }
        }
        const res = await saveBudgetChecked(item, plan.period);
        if (res && res.budgets) { payload.budgets = res.budgets; DB.budgets = res.budgets; }
        else if (res && res._offlineQueued) queued = true;
      } catch (e) {
        failure = e;
        break;
      }
    }
    writeSavedSeason(season);
    await refreshFromServer(payload);
    if (failure) { showActionError(failure); return; }
    Swal.fire({
      icon: 'success',
      title: t('amplop.saved_title'),
      text: queued ? t('amplop.saved_offline') : t('amplop.saved_body').replace('{period}', periodLabel(plan.period)),
      customClass: { popup: getSwalClass() }
    });
  }

  async function openAmplopRamadan() {
    const season = currentSeason(amplopTodayIso());
    if (!season) {
      Swal.fire({ icon: 'error', title: t('alert.failed'), text: t('amplop.season_failed'), customClass: { popup: getSwalClass() } });
      return;
    }
    sheet = buildDraft(season);
    for (;;) {
      const res = await Swal.fire({
        title: t('amplop.title'),
        html: sheetHtml(),
        focusConfirm: false,
        showCancelButton: true,
        confirmButtonText: t('amplop.review'),
        cancelButtonText: t('btn.batal'),
        customClass: { popup: getSwalClass() },
        didOpen: () => {
          bindNominalInputs(['amplopFitrahTarif', 'amplopThr'].concat(sheet.rows.filter((r) => r.key !== 'zakat_fitrah').map((r) => 'amplopAmt-' + r.key)));
          fillPeriodOptions();
          amplopSheetSync();
        },
        preConfirm: () => readSheetForReview()
      });
      if (!res.isConfirmed || !res.value) { sheet = null; return; }
      const plan = res.value;
      const review = await Swal.fire({
        title: t('amplop.review_title'),
        html: reviewHtml(plan),
        icon: 'question',
        showDenyButton: true,
        showCancelButton: true,
        confirmButtonText: t('amplop.confirm'),
        denyButtonText: t('amplop.back'),
        cancelButtonText: t('btn.batal'),
        customClass: { popup: getSwalClass() }
      });
      if (review.isDenied) continue;
      if (!review.isConfirmed) { sheet = null; return; }
      const chosenSeason = sheet.season;
      sheet = null;
      await applyAmplopPlan(plan, chosenSeason);
      return;
    }
  }

  function summaryPhaseText(progress) {
    if (progress.lebaranDay < 0) return t('amplop.phase_ramadan').replace('{day}', String(progress.ramadanDay));
    if (progress.lebaranDay === 0) return t('amplop.phase_lebaran');
    return t('amplop.phase_after').replace('{day}', String(progress.lebaranDay));
  }

  function renderAmplopRamadanSummary() {
    const el = byId('amplopRamadanSummary');
    if (!el) return;
    const today = amplopTodayIso();
    const season = currentSeason(today);
    const compute = () => computeAmplopProgress({
      season, todayIso: today, budgets: DB.budgets, transactions: DB.transactions,
      wallets: DB.wallets, payrollDay: DB.payrollDay
    });
    const seasonKey = season ? season.ramadanStart + '|' + season.syawalStart : 'none';
    const progress = !season ? null
      : (root.mkAgg && typeof root.mkAgg.get === 'function'
        ? root.mkAgg.get('amplop|' + today + '|' + seasonKey + '|' + (Number(DB.payrollDay) || 1), compute) : compute());
    if (!progress || !progress.active || !progress.rows.length) {
      el.classList.add('hide');
      el.textContent = '';
      return;
    }
    el.classList.remove('hide');
    const s = progress.season;
    const rowsHtml = progress.rows.map((r) => {
      const fraction = Math.min(r.percent, 100) / 100;
      const bar = r.over ? 'bg-rose-500' : (r.percent >= 80 ? 'bg-amber-500' : 'bg-emerald-500');
      const status = r.over
        ? `<p class="mt-1 text-xs font-semibold text-rose-600 dark:text-rose-400 tabular-nums">${escapeHtmlJS(t('amplop.over').replace('{amount}', fmtRp(r.used - r.amplop)))}</p>`
        : '';
      return `
        <li>
          <div class="flex items-baseline justify-between gap-2 text-xs">
            <span class="flex items-center gap-1.5 min-w-0 font-semibold text-slate-700 dark:text-slate-200"><i class="ph ph-${escapeHtmlJS(r.icon)} shrink-0 text-brand dark:text-brand-ink" aria-hidden="true"></i><span class="break-words">${escapeHtmlJS(r.category)}</span></span>
            <span class="shrink-0 tabular-nums text-slate-600 dark:text-slate-300">${escapeHtmlJS(fmtRp(r.used))} / ${escapeHtmlJS(fmtRp(r.amplop))}</span>
          </div>
          <div class="mt-1.5 h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden" role="progressbar" aria-label="${escapeHtmlJS(t('amplop.progress_aria').replace('{name}', r.category))}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.min(r.percent, 100).toFixed(0)}">
            <div class="mk-fill-bar ${bar} h-full w-full rounded-full" data-fraction="${fraction.toFixed(3)}" style="--mk-fill: ${fraction.toFixed(3)}"></div>
          </div>${status}
        </li>`;
    }).join('');
    renderHtml(el, `
      <section class="rounded-2xl sm:rounded-3xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 mk-card-surface p-4 sm:p-5" aria-labelledby="amplopSummaryTitle">
        <div class="flex items-start justify-between gap-3">
          <div class="flex items-start gap-2.5 min-w-0">
            <span class="w-9 h-9 rounded-xl bg-brand/10 text-brand dark:text-brand-ink flex items-center justify-center shrink-0"><i class="ph ph-moon text-lg" aria-hidden="true"></i></span>
            <div class="min-w-0">
              <h3 id="amplopSummaryTitle" class="text-sm sm:text-base font-bold text-slate-800 dark:text-white">${escapeHtmlJS(t('amplop.title'))}</h3>
              <p class="text-xs text-slate-500 dark:text-slate-400 tabular-nums">${escapeHtmlJS(summaryPhaseText(progress))} · ${escapeHtmlJS(formatDay(s.ramadanStart) + ' – ' + formatDay(s.windowEnd, true))}</p>
            </div>
          </div>
          <button type="button" ${mkActionAttrs('openAmplopRamadan')} class="min-h-11 px-3 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors shrink-0">${escapeHtmlJS(t('amplop.edit'))}</button>
        </div>
        <p class="mt-3 text-sm text-slate-700 dark:text-slate-200 tabular-nums">${escapeHtmlJS(t('amplop.summary_total').replace('{used}', fmtRp(progress.totalUsed)).replace('{total}', fmtRp(progress.totalAmplop)))}</p>
        <ul class="mt-3 space-y-3">${rowsHtml}</ul>
      </section>`);
    if (root.mkMotion && typeof root.mkMotion.fillBars === 'function') root.mkMotion.fillBars(el);
  }

  const pureApi = {
    AMPLOP_DEFS, FITRAH_DEFAULT_PER_JIWA, LEBARAN_TAIL_DAYS,
    isoToDayNum, dayNumToIso, addDaysIso,
    tabularHijriToDayNum, tabularHijriFromDayNum, createUmmAlQuraReader, findHijriMonthStart,
    seasonForHijriYear, computeRamadanSeason, applySeasonOverride, validSeasonDates,
    periodForDate, seasonPeriods, defaultSeasonPeriod,
    computeZakatFitrah, roundUpSuggestion, buildAmplopSuggestions, rebaseAmplopRows, buildAmplopPlan,
    findPeriodBudget, planItemStillMatches,
    computeAmplopProgress, lastThrIncome
  };
  root.mkAmplopRamadan = pureApi;
  Object.assign(root, { openAmplopRamadan, amplopSheetSync, renderAmplopRamadanSummary });
  if (typeof module !== 'undefined' && module.exports) module.exports = pureApi;
})(typeof window !== 'undefined' ? window : globalThis);
