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

  // ============================================================
  // Gelombang 5 update besar: multi-mata-uang per dompet.
  // Prinsip (audit bookkeeper/controller + appsec): angka mata
  // uang berbeda TIDAK PERNAH dijumlahkan. Semua agregat lama
  // (budget, runway, kekayaan bersih IDR, utang/piutang IDR)
  // kini eksplisit hanya menghitung IDR — untuk data lama yang
  // semuanya IDR hasilnya identik persis. Saldo valas tampil
  // terpisah per mata uang; konversi ke IDR hanya memakai kurs
  // MANUAL milik pengguna (rate = IDR per 1 unit valas) yang
  // berlabel sumber+tanggal, tidak pernah kurs tebakan/basi
  // diam-diam. Mata uang dompet dikunci sejak dibuat supaya
  // histori tidak ditafsir ulang (lihat migrasi G5).
  // ============================================================
  const SUPPORTED_CURRENCIES = [
    { code: 'IDR', symbol: 'Rp', decimals: 0, nameId: 'Rupiah', nameEn: 'Indonesian Rupiah' },
    { code: 'USD', symbol: '$', decimals: 2, nameId: 'Dolar AS', nameEn: 'US Dollar' },
    { code: 'SGD', symbol: 'S$', decimals: 2, nameId: 'Dolar Singapura', nameEn: 'Singapore Dollar' },
    { code: 'EUR', symbol: '€', decimals: 2, nameId: 'Euro', nameEn: 'Euro' },
    { code: 'GBP', symbol: '£', decimals: 2, nameId: 'Poundsterling', nameEn: 'British Pound' },
    { code: 'AUD', symbol: 'A$', decimals: 2, nameId: 'Dolar Australia', nameEn: 'Australian Dollar' },
    { code: 'JPY', symbol: '¥', decimals: 0, nameId: 'Yen Jepang', nameEn: 'Japanese Yen' },
    { code: 'MYR', symbol: 'RM', decimals: 2, nameId: 'Ringgit Malaysia', nameEn: 'Malaysian Ringgit' },
    { code: 'CNY', symbol: '¥', decimals: 2, nameId: 'Yuan Tiongkok', nameEn: 'Chinese Yuan' },
    { code: 'USDT', symbol: 'USDT', decimals: 2, nameId: 'Tether (USDT)', nameEn: 'Tether (USDT)' },
    { code: 'USDC', symbol: 'USDC', decimals: 2, nameId: 'USD Coin (USDC)', nameEn: 'USD Coin (USDC)' }
  ];
  const CURRENCY_BY_CODE = {};
  SUPPORTED_CURRENCIES.forEach((c) => { CURRENCY_BY_CODE[c.code] = c; });
  function normalizeCurrency(code) {
    const c = String(code || '').trim().toUpperCase();
    return CURRENCY_BY_CODE[c] ? c : 'IDR';
  }
  function isSupportedCurrency(code) {
    return Boolean(CURRENCY_BY_CODE[String(code || '').trim().toUpperCase()]);
  }
  function currencyDecimals(code) { return CURRENCY_BY_CODE[normalizeCurrency(code)].decimals; }
  function currencySymbol(code) { return CURRENCY_BY_CODE[normalizeCurrency(code)].symbol; }
  function walletCurrency(wallet) { return normalizeCurrency(wallet && wallet.currency); }
  // Mata uang transaksi: snapshot kolom currency (diisi server dari
  // dompetnya); fallback dompet pemiliknya; terakhir IDR (data lama).
  function txCurrency(tx, wallets) {
    if (tx && tx.currency) return normalizeCurrency(tx.currency);
    if (tx && tx.walletId && Array.isArray(wallets)) {
      const w = wallets.find((x) => x && String(x.id) === String(tx.walletId));
      if (w) return walletCurrency(w);
    }
    return 'IDR';
  }
  function isIdrTx(tx, wallets) { return txCurrency(tx, wallets) === 'IDR'; }
  // Bulatkan ke desimal mata uangnya (sen untuk USD/SGD/dll,
  // rupiah penuh untuk IDR) — tidak ada sisa float tampil.
  function roundMoney(amount, code) {
    const n = Number(amount);
    if (!Number.isFinite(n)) return 0;
    const f = Math.pow(10, currencyDecimals(code));
    return Math.round(n * f) / f;
  }
  const _moneyFmtCache = {};
  function _moneyFmt(key, make) {
    if (!_moneyFmtCache[key]) _moneyFmtCache[key] = make();
    return _moneyFmtCache[key];
  }
  function formatMoney(amount, code, locale) {
    const cur = normalizeCurrency(code);
    const meta = CURRENCY_BY_CODE[cur];
    const n = Number(amount) || 0;
    if (cur === 'USDT' || cur === 'USDC') {
      const body = _moneyFmt((locale || 'id-ID') + '|' + cur + '|6', () => new Intl.NumberFormat(locale || 'id-ID', {
        minimumFractionDigits: meta.decimals, maximumFractionDigits: 6
      })).format(n);
      return cur + ' ' + body;
    }
    try {
      return _moneyFmt((locale || 'id-ID') + '|' + cur, () => new Intl.NumberFormat(locale || 'id-ID', {
        style: 'currency', currency: cur,
        minimumFractionDigits: meta.decimals, maximumFractionDigits: meta.decimals
      })).format(n);
    } catch (_) {
      return cur + ' ' + n.toFixed(meta.decimals);
    }
  }
  // Kurs manual pengguna: { USD: { rate, updatedAt, source } }
  // rate = IDR per 1 unit valas. Entri tidak valid dibuang, bukan
  // ditebak. IDR tidak pernah butuh kurs.
  function normalizeManualRates(raw) {
    const out = {};
    let src = raw;
    if (typeof src === 'string') {
      try { src = JSON.parse(src || '{}'); } catch (_) { src = {}; }
    }
    if (!src || typeof src !== 'object' || Array.isArray(src)) return out;
    Object.keys(src).forEach((key) => {
      const code = String(key || '').trim().toUpperCase();
      if (!isSupportedCurrency(code) || code === 'IDR') return;
      const entry = src[key] && typeof src[key] === 'object' ? src[key] : { rate: src[key] };
      const rate = Number(entry.rate);
      if (!Number.isFinite(rate) || rate <= 0 || rate > 1e12) return;
      out[code] = {
        rate,
        updatedAt: /^\d{4}-\d{2}-\d{2}/.test(String(entry.updatedAt || ''))
          ? String(entry.updatedAt).slice(0, 10) : '',
        source: String(entry.source || 'manual').slice(0, 40) || 'manual'
      };
    });
    return out;
  }
  // Total per mata uang dari saldo dompet. Urutan stabil: IDR dulu,
  // lalu alfabet — supaya tampilan tidak melompat antar-render.
  function walletTotalsByCurrency(wallets, walletBalances) {
    const totals = {};
    (Array.isArray(wallets) ? wallets : []).forEach((w) => {
      if (!w) return;
      const code = walletCurrency(w);
      totals[code] = roundMoney((totals[code] || 0) + (Number(walletBalances && walletBalances[w.id]) || 0), code);
    });
    return Object.keys(totals)
      .sort((a, b) => (a === 'IDR' ? -1 : b === 'IDR' ? 1 : a.localeCompare(b)))
      .map((code) => ({ currency: code, total: totals[code] }));
  }
  // Konversi total valas ke IDR HANYA untuk mata uang yang kurs
  // manualnya ada; sisanya dilaporkan sebagai missing (tidak ikut
  // total, tidak ditebak). convertedIdr dibulatkan rupiah penuh.
  function convertTotalsToIdr(totalsByCurrency, manualRates) {
    const rates = normalizeManualRates(manualRates);
    let convertedIdr = 0;
    const converted = [];
    const missing = [];
    (Array.isArray(totalsByCurrency) ? totalsByCurrency : []).forEach((row) => {
      if (!row || row.currency === 'IDR') return;
      const entry = rates[row.currency];
      if (!entry) { missing.push(row.currency); return; }
      const idr = Math.round((Number(row.total) || 0) * entry.rate);
      convertedIdr += idr;
      converted.push({ currency: row.currency, total: row.total, rate: entry.rate, updatedAt: entry.updatedAt, source: entry.source, idr });
    });
    return { convertedIdr, converted, missing };
  }
  // Kurs tersirat transfer beda mata uang: unit tujuan per 1 unit
  // asal, dari dua nominal yang benar-benar dicatat pengguna.
  function impliedTransferRate(fromNominal, toNominal) {
    const a = Number(fromNominal); const b = Number(toNominal);
    if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0 || b <= 0) return null;
    return b / a;
  }

  // Parse nominal masukan per mata uang. IDR: titik ribuan, koma
  // desimal (perilaku lama). Valas: terima 1.250,50 maupun
  // 1,250.50 maupun 1250.50 — pemisah desimal adalah yang terakhir
  // muncul; titik tunggal diikuti 1-2 digit = desimal, diikuti
  // tepat 3 digit berulang = ribuan. Tidak menebak di luar itu.
  function parseMoneyInput(raw, code) {
    if (typeof raw === 'number') return Number.isFinite(raw) ? raw : NaN;
    let str = String(raw || '').trim().replace(/^(rp|usdt|usdc|s\$|a\$|rm|[$€£¥])\s*/i, '').replace(/\s+/g, '');
    if (!str) return NaN;
    const neg = str.startsWith('-');
    if (neg) str = str.slice(1);
    if (!/^[0-9.,]+$/.test(str)) return NaN;
    const lastDot = str.lastIndexOf('.');
    const lastComma = str.lastIndexOf(',');
    let normalized;
    if (lastDot >= 0 && lastComma >= 0) {
      normalized = lastComma > lastDot
        ? str.replace(/\./g, '').replace(',', '.')
        : str.replace(/,/g, '');
    } else if (lastComma >= 0) {
      const parts = str.split(',');
      normalized = parts.length === 2 && parts[1].length !== 3
        ? parts[0].replace(/\./g, '') + '.' + parts[1]
        : str.replace(/,/g, '');
    } else if (lastDot >= 0) {
      const parts = str.split('.');
      const isThousands = parts.length > 1 && parts.slice(1).every((x) => x.length === 3);
      normalized = isThousands ? str.replace(/\./g, '') : str;
    } else normalized = str;
    const n = Number(normalized);
    if (!Number.isFinite(n)) return NaN;
    return neg ? -n : n;
  }

  function isDebtCategory(category) {
    const value = cleanCategoryLabel(category);
    return /^(utang|piutang)/i.test(value);
  }

  // Q-23 (G7): satu sumber pola kategori arsip utang/piutang
  // (v3.41: "Utang#A: Nama", "Utang#U: Nama", "Piutang#P: Nama").
  const ARCHIVED_DEBT_RE = /^(?:Utang#([AU])|Piutang#(P)): (.+)$/;
  const ARCHIVED_DEBT_GROUPS = { A: 'UtangApp', U: 'UtangPerson', P: 'Piutang' };
  function isArchivedDebtCategory(category) {
    return ARCHIVED_DEBT_RE.test(String(category == null ? '' : category));
  }
  function parseArchivedDebtCategory(category) {
    const m = ARCHIVED_DEBT_RE.exec(String(category == null ? '' : category));
    return m ? { group: ARCHIVED_DEBT_GROUPS[m[1] || m[2]], name: m[3] } : null;
  }

  // U28/U36: satu predikat bersama — penyesuaian saldo bukan arus
  // pemasukan/pengeluaran (hanya mengubah saldo dompet), sama seperti
  // utang/piutang yang bukan belanja/penghasilan biasa.
  function isAdjustmentCategory(category) {
    return normalizeCategoryKey(cleanCategoryLabel(category)) === 'penyesuaian saldo';
  }
  function isNonFlowCategory(category) {
    return isDebtCategory(category) || isAdjustmentCategory(category);
  }
  // S3 penantang PR #90: SATU predikat "arus IDR yang boleh masuk
  // total rupiah" — bukan utang/piutang/penyesuaian (case-insensitive,
  // spasi diabaikan) dan mata uang transaksi IDR (snapshot currency,
  // fallback dompet pemiliknya). Semua total harian/mingguan/hero/
  // rekap memakai ini supaya angkanya satu sumber.
  function isCountableFlowTx(tx, wallets) {
    return Boolean(tx) && !isNonFlowCategory(tx.kategori) && isIdrTx(tx, wallets);
  }

  // Satu lintasan untuk dua periode gajian. Tidak menyimpan salinan transaksi.
  function reviewTotals(db) {
    const range = getPeriodRange(db.currentPeriod, db.payrollDay);
    const prior = getPeriodRange(shiftPeriod(db.currentPeriod, -1), db.payrollDay);
    const buckets = new Map();
    let income = 0, expense = 0, previous = 0, count = 0, previousCount = 0;
    for (const row of db.transactions || []) {
      const date = String(row?.tanggal || '').slice(0, 10);
      const value = Number(row?.nominal);
      if (date < prior.start || date > range.end || !Number.isFinite(value) || value <= 0 ||
          !isCountableFlowTx(row, db.wallets || [])) continue;
      const current = date >= range.start;
      if (row.tipe === 'Pemasukan') {
        if (current) { income += value; count++; } else previousCount++;
        continue;
      }
      if (row.tipe !== 'Pengeluaran') continue;
      const name = String(row.kategori || '').trim();
      const key = name.toLowerCase();
      const bucket = buckets.get(key) || { name, value: 0, before: 0 };
      if (current) {
        expense += value;
        bucket.value += value;
        bucket.name = name;
        count++;
      } else {
        previous += value;
        bucket.before += value;
        previousCount++;
      }
      buckets.set(key, bucket);
    }
    let largest = null, rise = null;
    for (const item of buckets.values()) {
      const delta = item.value - item.before;
      if (item.value > (largest?.value || 0)) largest = item;
      // Q-27 (G7): kenaikan hanya bermakna bila periode lalu punya pengeluaran.
      if (previous > 0 && delta > (rise?.delta || 0)) rise = { name: item.name, delta };
    }
    const surplus = income - expense;
    const score = income ? Math.max(0, Math.min(100, Math.round(500 * surplus / income))) : null;
    return { count, income, expense, previous: previousCount ? previous : null, largest, rise, surplus, score };
  }

  function reviewCashFlow(db, cut = 10, totals = reviewTotals(db)) {
    const { largest, surplus } = totals;
    const saving = Math.round((largest?.value || 0) * Math.max(0, Math.min(100, Number(cut) || 0)) / 100);
    const goal = (db.goals || []).find(g => !db.goalGoldGrams?.[g.id] &&
      (!g.currency || g.currency === 'IDR') && Number(g.targetAmount) > Number(g.currentAmount));
    const monthly = surplus + saving;
    const months = goal && monthly > 0 ? Math.ceil((goal.targetAmount - goal.currentAmount) / monthly) : null;
    return { ...totals, saving, months, goal: goal?.name };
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
      // G5: budget berbasis IDR — pengeluaran dompet valas tidak
      // dicampur ke realisasi budget rupiah.
      if (transaction.tipe !== 'Pengeluaran' ||
          isNonFlowCategory(label) ||
          !isIdrTx(transaction) ||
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

  // summarizeFn opsional (tambal lag 2): penyedia ringkasan ter-cache
  // per periode dari lapisan UI (mkAgg); tanpa itu perilaku murni lama.
  function monthlyTrend(budgets, transactions, endPeriod, payrollDay, count, summarizeFn) {
    const total = Math.max(1, Math.min(60, Math.trunc(Number(count) || 6)));
    parsePeriod(endPeriod);
    return Array.from({ length: total }, (_, index) => {
      const period = shiftPeriod(endPeriod, index - total + 1);
      return typeof summarizeFn === 'function'
        ? summarizeFn(period)
        : summarizePeriod(budgets, transactions, period, payrollDay);
    });
  }

  function periodInsights(budgets, transactions, period, payrollDay, summarizeFn) {
    const summarize = typeof summarizeFn === 'function'
      ? summarizeFn
      : (target) => summarizePeriod(budgets, transactions, target, payrollDay);
    const current = summarize(period);
    const previousPeriod = shiftPeriod(period, -1);
    const previous = summarize(previousPeriod);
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

  function isCreditWalletKind(kind) {
    const k = String(kind || '').trim().toLowerCase();
    return k === 'credit_card' || k === 'paylater';
  }

  // v3.40: saldo negatif dompet kartu kredit/PayLater Rupiah adalah
  // TAGIHAN (utang), bukan uang yang berkurang. Tagihan dipindah dari
  // total kas ke total utang; kelebihan bayar (saldo positif) tetap
  // terhitung uang. Kekayaan bersih tidak bergeser karena kas naik
  // persis sebesar utang naik. Dompet kredit valas tidak disentuh:
  // utang di total ini hanya Rupiah.
  function creditBillsIdr(wallets, walletBalances) {
    const byWallet = {};
    let total = 0;
    (Array.isArray(wallets) ? wallets : []).forEach((w) => {
      if (!w || !isCreditWalletKind(w.kind) || walletCurrency(w) !== 'IDR') return;
      const bal = Number(walletBalances && walletBalances[w.id]) || 0;
      const bill = bal < 0 ? roundMoney(-bal, 'IDR') : 0;
      byWallet[w.id] = bill;
      total += bill;
    });
    return { total: roundMoney(total, 'IDR'), byWallet };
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
      // G5: sisi masuk memakai toNominal (mata uang tujuan) bila ada;
      // transfer lama/sama mata uang toNominal kosong = nominal.
      const toN = (x.toNominal !== null && x.toNominal !== undefined && x.toNominal !== '')
        ? Number(x.toNominal) || 0 : n;
      if (x.fromWallet && bal.has(x.fromWallet)) bal.set(x.fromWallet, bal.get(x.fromWallet) - (n + f));
      if (x.toWallet && bal.has(x.toWallet)) bal.set(x.toWallet, bal.get(x.toWallet) + toN);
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

    const debtByCurrency = {};
    transactions.forEach((t) => {
      const cat = cleanCategoryLabel(t.kategori);
      const catKey = normalizeCategoryKey(cat);
      const amount = Number(t.nominal) || 0;
      const cur = txCurrency(t, wallets);
      const isPiutang = /^piutang/i.test(cat);
      const isUtang = !isPiutang && /^utang/i.test(cat);
      if ((isPiutang || isUtang) && !isArchivedDebtCategory(cat)) {
        const delta = isPiutang
          ? (t.tipe === 'Pengeluaran' ? amount : -amount)
          : (t.tipe === 'Pemasukan' ? amount : -amount);
        if (!debtByCurrency[cur]) debtByCurrency[cur] = { utang: 0, piutang: 0 };
        if (isPiutang) debtByCurrency[cur].piutang += delta; else debtByCurrency[cur].utang += delta;
        // Total utang/piutang lama = IDR saja (tidak dicampur valas).
        if (cur === 'IDR') {
          if (isPiutang) piutangTotal += delta; else utangTotal += delta;
        }
      }
      if (cur === 'IDR') saldoKasFallback += walletCashDelta(t);
      if (cur !== 'IDR') return;
      if (!isNonFlowCategory(cat) && isInPeriod(t.tanggal, period, payrollDay)) {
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

    const totalsByCurrency = walletTotalsByCurrency(wallets, walletBalances);
    const idrRow = totalsByCurrency.find((r) => r.currency === 'IDR');
    // walletsTotal lama kini eksplisit total dompet IDR saja; untuk
    // data lama (semua IDR) nilainya identik dengan sebelumnya.
    const walletsTotal = wallets.length ? (idrRow ? idrRow.total : 0) : saldoKasFallback;
    // walletsTotal/utangTotal di atas tetap mentah (paritas dengan
    // agregat server, compareServerAggregates). Angka tampil memakai
    // cashWalletsTotal/utangTotalWithCredit: tagihan kredit pindah
    // dari kas ke utang, jumlah bersihnya sama.
    const creditBills = creditBillsIdr(wallets, walletBalances);
    return {
      incomeTotal,
      expenseTotal,
      incomeByCat: buildLabeledMap(incomeTotals, incomeLabels),
      expenseByCat: buildLabeledMap(expenseTotals, expenseLabels),
      walletsTotal,
      walletBalances,
      walletTotalsByCurrency: totalsByCurrency,
      hasForeignWallets: totalsByCurrency.some((r) => r.currency !== 'IDR'),
      debtByCurrency,
      utangTotal,
      piutangTotal,
      creditBillTotal: creditBills.total,
      creditBillByWallet: creditBills.byWallet,
      cashWalletsTotal: walletsTotal + creditBills.total,
      utangTotalWithCredit: utangTotal + creditBills.total
    };
  }

  // Satu aturan untuk semua angka ringkas (Dashboard, halaman Utang,
  // payload AI/rasio): kas tanpa tagihan kredit, utang termasuk
  // tagihan kredit. netWorth = kas + aset + piutang - utang.
  function headlineTotals(flows, assetsTotal) {
    const f = flows || {};
    const hasSplit = Number.isFinite(f.cashWalletsTotal) && Number.isFinite(f.utangTotalWithCredit);
    const saldoKas = hasSplit ? f.cashWalletsTotal : (Number(f.walletsTotal) || 0);
    const utangTotal = hasSplit ? f.utangTotalWithCredit : (Number(f.utangTotal) || 0);
    const piutangTotal = Number(f.piutangTotal) || 0;
    const assets = Number(assetsTotal) || 0;
    return {
      saldoKas,
      utangTotal,
      piutangTotal,
      creditBillTotal: Number(f.creditBillTotal) || 0,
      netWorth: saldoKas + assets + piutangTotal - utangTotal
    };
  }

  function monthlyCashflowSeries(transactions, endPeriod, payrollDay, count) {
    const total = Math.max(1, Math.min(60, Math.trunc(Number(count) || 6)));
    parsePeriod(endPeriod);
    const list = Array.isArray(transactions) ? transactions : [];
    return Array.from({ length: total }, (_, index) => {
      const period = shiftPeriod(endPeriod, index - total + 1);
      let incomeTotal = 0;
      let expenseTotal = 0;
      list.forEach((transaction) => {
        if (isNonFlowCategory(transaction.kategori) || !isIdrTx(transaction) || !isInPeriod(transaction.tanggal, period, payrollDay)) {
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
    const { incomeTotal, expenseTotal, incomeByCat, expenseByCat, piutangTotal } = flows;

    const assetsTotal = assets.reduce((sum, a) => sum + (Number(a.value) || 0), 0);
    // v3.40: walletsTotal = kas tanpa tagihan kredit, utangTotal
    // termasuk tagihan kredit (headlineTotals). netWorth identik.
    const headline = headlineTotals(flows, assetsTotal);
    const walletsTotal = headline.saldoKas;
    const utangTotal = headline.utangTotal;
    const netWorth = headline.netWorth;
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
      walletTotalsByCurrency: flows.walletTotalsByCurrency,
      hasForeignWallets: flows.hasForeignWallets,
      assetsTotal,
      utangTotal,
      piutangTotal,
      creditBillTotal: headline.creditBillTotal,
      netWorth,
      goalsSummary,
      recurringSummary
    };
  }

  function parseOptionalRolloverCap(raw) {
    if (raw === null || raw === undefined || raw === '') return null;
    const val = Number(raw);
    return (Number.isFinite(val) && val >= 0) ? val : null;
  }

  function computeBudgetRollovers(budgets, transactions, period, payrollDay, maxLookback) {
    const activePeriod = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(period || '')) ? String(period) : '';
    const byCategoryKey = new Map();
    if (!activePeriod) return { period: activePeriod, totalRollover: 0, byCategoryKey };

    const lookback = Math.max(1, Math.min(12, Math.trunc(Number(maxLookback) || 6)));
    const budgetIndex = new Map();
    (budgets || []).forEach((b) => {
      if (!b) return;
      const p = String(b.bulan || '').slice(0, 7);
      const k = normalizeCategoryKey(b.kategori);
      if (!p || !k) return;
      budgetIndex.set(p + '|' + k, b);
    });

    const actualCache = new Map();
    const getPeriodActual = (targetPeriod, catKey) => {
      let map = actualCache.get(targetPeriod);
      if (!map) {
        map = new Map();
        (transactions || []).forEach((tx) => {
          if (!tx || tx.tipe !== 'Pengeluaran' || isNonFlowCategory(tx.kategori) || !isIdrTx(tx)) return;
          if (!isInPeriod(tx.tanggal, targetPeriod, payrollDay)) return;
          const k = normalizeCategoryKey(tx.kategori);
          if (!k) return;
          map.set(k, (map.get(k) || 0) + (Number(tx.nominal) || 0));
        });
        actualCache.set(targetPeriod, map);
      }
      return map.get(catKey) || 0;
    };

    const currentBudgets = (budgets || []).filter((b) => b && String(b.bulan || '').slice(0, 7) === activePeriod);
    let totalRollover = 0;

    currentBudgets.forEach((b) => {
      const key = normalizeCategoryKey(b.kategori);
      if (!key) return;
      const basePlan = Number(b.jumlah) || 0;
      const rolloverEnabled = Boolean(b.rolloverEnabled ?? b.rollover_enabled);
      const rolloverCap = parseOptionalRolloverCap(b.rolloverCap ?? b.rollover_cap);

      if (!rolloverEnabled) {
        byCategoryKey.set(key, {
          categoryKey: key,
          basePlan,
          rolloverAmount: 0,
          effectivePlan: basePlan,
          rolloverEnabled: false,
          rolloverCap
        });
        return;
      }

      const chain = [];
      for (let offset = 1; offset <= lookback; offset += 1) {
        const prevPeriod = shiftPeriod(activePeriod, -offset);
        const prevBudget = budgetIndex.get(prevPeriod + '|' + key);
        if (!prevBudget) break;
        chain.unshift({ period: prevPeriod, budget: prevBudget });
      }

      let carry = 0;
      chain.forEach(({ period: prevP, budget: prevB }) => {
        const prevPlan = Number(prevB.jumlah) || 0;
        const prevActual = getPeriodActual(prevP, key);
        const prevCap = parseOptionalRolloverCap(prevB.rolloverCap ?? prevB.rollover_cap);
        carry = Math.max(0, (prevPlan + carry) - prevActual);
        if (prevCap !== null) carry = Math.min(carry, prevCap);
      });

      if (rolloverCap !== null) carry = Math.min(carry, rolloverCap);
      carry = Math.round(carry);
      totalRollover += carry;

      byCategoryKey.set(key, {
        categoryKey: key,
        basePlan,
        rolloverAmount: carry,
        effectivePlan: basePlan + carry,
        rolloverEnabled: true,
        rolloverCap
      });
    });

    return { period: activePeriod, totalRollover, byCategoryKey };
  }

  function computeCreditWalletSummary(wallet, balance, todayStr) {
    const kind = String((wallet && wallet.kind) || '');
    const isCredit = kind === 'credit_card' || kind === 'paylater';
    const rawBal = Number(balance) || 0;
    const toDay = (v) => {
      const n = Number(v);
      return Number.isFinite(n) && n >= 1 && n <= 31 ? Math.trunc(n) : null;
    };
    const billingDay = isCredit ? toDay(wallet.billingDay ?? wallet.billing_day) : null;
    const dueDay = isCredit ? toDay(wallet.dueDay ?? wallet.due_day) : null;
    const creditLimit = isCredit ? Math.max(0, Number(wallet.creditLimit ?? wallet.credit_limit) || 0) : 0;
    const usedAmount = isCredit ? Math.max(0, -rawBal) : 0;
    const availableLimit = isCredit
      ? (creditLimit > 0 ? Math.max(0, creditLimit - usedAmount + Math.max(0, rawBal)) : 0)
      : Math.max(0, rawBal);
    const utilizationPct = (isCredit && creditLimit > 0)
      ? Math.min(999, Math.round((usedAmount / creditLimit) * 1000) / 10)
      : 0;
    let status = 'standard';
    if (isCredit) {
      if (creditLimit > 0 && usedAmount > creditLimit) status = 'over';
      else if (creditLimit > 0 && utilizationPct >= 80) status = 'warning';
      else status = usedAmount > 0 ? 'active' : 'clear';
    }
    let nextDueDate = '';
    let daysUntilDue = null;
    if (isCredit && dueDay) {
      const curStr = /^\d{4}-\d{2}-\d{2}$/.test(String(todayStr || '')) ? String(todayStr).slice(0, 10) : formatDate(new Date());
      const [cy, cm, cd] = curStr.split('-').map(Number);
      const clampDate = (yr, mo, d) => {
        const dim = new Date(Date.UTC(yr, mo, 0)).getUTCDate();
        return `${yr}-${String(mo).padStart(2, '0')}-${String(Math.min(d, dim)).padStart(2, '0')}`;
      };
      nextDueDate = clampDate(cy, cm, dueDay);
      if (nextDueDate < curStr) {
        const ny = cm === 12 ? cy + 1 : cy;
        const nm = cm === 12 ? 1 : cm + 1;
        nextDueDate = clampDate(ny, nm, dueDay);
      }
      const [dy, dm, dd] = nextDueDate.split('-').map(Number);
      daysUntilDue = Math.round((Date.UTC(dy, dm - 1, dd) - Date.UTC(cy, cm - 1, cd)) / 86400000);
    }
    return {
      isCredit,
      creditLimit,
      usedAmount,
      availableLimit,
      utilizationPct,
      status,
      billingDay,
      dueDay,
      nextDueDate,
      daysUntilDue
    };
  }

  function resolveChartCycleCount(transactions, endPeriod, payrollDay, rangeKey) {
    const rk = String(rangeKey || '6m').toLowerCase();
    if (rk === '3m') return 3;
    if (rk === '6m') return 6;
    if (rk === '12m') return 12;
    if (rk !== 'all') return 6;
    const { year: ey, month: em } = parsePeriod(endPeriod);
    const endIdx = ey * 12 + (em - 1);
    const pd = Math.max(1, Math.min(28, Math.trunc(Number(payrollDay) || 1)));
    let minIdx = endIdx;
    let found = false;
    (Array.isArray(transactions) ? transactions : []).forEach((tx) => {
      const ds = String((tx && tx.tanggal) || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(ds)) return;
      let y = Number(ds.slice(0, 4));
      let m = Number(ds.slice(5, 7));
      const d = Number(ds.slice(8, 10));
      if (pd > 1 && d >= pd) { m += 1; if (m > 12) { m = 1; y += 1; } }
      const idx = y * 12 + (m - 1);
      if (idx <= endIdx && idx < minIdx) {
        minIdx = idx;
        found = true;
      }
    });
    if (!found) return 6;
    return Math.max(3, Math.min(60, (endIdx - minIdx) + 1));
  }

  // Gelombang 1 muat bertahap: bandingkan agregat server
  // (RPC get_financial_aggregates) dengan hitungan klien dari
  // seluruh riwayat. Murni pembanding bayangan gelombang ini —
  // angka tampil tetap dari klien. Toleransi 1 rupiah untuk
  // beda numeric (server) vs float (klien).
  function compareServerAggregates(server, client) {
    const diffs = [];
    if (!server || typeof server !== 'object' || !client) {
      return { match: false, diffs: ['agregat server tidak tersedia'] };
    }
    const near = (a, b) => Math.abs((Number(a) || 0) - (Number(b) || 0)) <= 1;
    if (!near(server.wallets_total, client.walletsTotal)) diffs.push('wallets_total');
    if (!near(server.utang_total, client.utangTotal)) diffs.push('utang_total');
    if (!near(server.piutang_total, client.piutangTotal)) diffs.push('piutang_total');
    const serverWallets = server.wallet_balances || {};
    const clientWallets = client.walletBalances || {};
    const ids = new Set([...Object.keys(serverWallets), ...Object.keys(clientWallets)]);
    ids.forEach((id) => {
      if (!near(serverWallets[id], clientWallets[id])) diffs.push('wallet:' + id);
    });
    return { match: diffs.length === 0, diffs };
  }


  // ============================================================
  // Gelombang 4 update besar: recurring fleksibel + rekomendasi.
  // Semua hitungan tanggal memakai komponen ISO (YYYY-MM-DD) dan
  // aritmetika UTC murni — tidak pernah Date lokal — supaya hasil
  // identik di zona waktu mana pun (WIB/UTC) dan lintas bulan
  // pendek/kabisat (hari di-clamp ke akhir bulan, lalu kembali ke
  // hari acuan pada bulan berikutnya karena selalu dihitung dari
  // tanggal acuan, bukan dari kemunculan sebelumnya).
  // ============================================================
  function isValidIsoDay(value) {
    const v = String(value || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || v.startsWith('0000-')) return false;
    const [y, m, d] = v.split('-').map(Number);
    if (m < 1 || m > 12 || d < 1 || d > 31) return false;
    return new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10) === v;
  }
  function isoDayMs(v) { const [y, m, d] = String(v).slice(0, 10).split('-').map(Number); return Date.UTC(y, m - 1, d); }
  function addDaysIsoDay(v, days) { return new Date(isoDayMs(v) + days * 86400000).toISOString().slice(0, 10); }
  function daysInMonth(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
  // Tambah N bulan dari tanggal acuan; hari di-clamp (31 Jan +1 bln
  // = 28/29 Feb; +2 bln dari acuan yang sama = 31 Mar lagi).
  function addMonthsClamped(anchor, months) {
    const [y, m, d] = String(anchor).slice(0, 10).split('-').map(Number);
    const idx = (y * 12 + (m - 1)) + months;
    const ny = Math.floor(idx / 12); const nm = (idx % 12) + 1;
    const nd = Math.min(d, daysInMonth(ny, nm));
    return ny + '-' + String(nm).padStart(2, '0') + '-' + String(nd).padStart(2, '0');
  }
  function normalizeRecurringRule(rec) {
    const r = rec && typeof rec === 'object' ? rec : {};
    let frequency = String(r.frequency || 'monthly').toLowerCase();
    if (!['weekly', 'biweekly', 'monthly', 'yearly'].includes(frequency)) frequency = 'monthly';
    let intervalCount = Math.trunc(Number(r.intervalCount ?? r.interval_count) || 1);
    if (!Number.isFinite(intervalCount) || intervalCount < 1) intervalCount = 1;
    if (intervalCount > 12) intervalCount = 12;
    // Jadwal lama 'biweekly' = mingguan interval 2 (arti tidak berubah).
    if (frequency === 'biweekly') { frequency = 'weekly'; intervalCount = 2; }
    const anchorRaw = String(r.anchorDate ?? r.anchor_date ?? '').slice(0, 10);
    const endsRaw = String(r.endsOn ?? r.ends_on ?? '').slice(0, 10);
    const skippedRaw = r.skippedDates ?? r.skipped_dates ?? [];
    const skippedDates = (Array.isArray(skippedRaw) ? skippedRaw : [])
      .map((d) => String(d || '').slice(0, 10)).filter(isValidIsoDay);
    let dayOfMonth = Math.trunc(Number(r.dayOfMonth ?? r.day_of_month) || 1);
    dayOfMonth = Math.max(1, Math.min(31, dayOfMonth));
    return {
      frequency, intervalCount,
      anchorDate: isValidIsoDay(anchorRaw) ? anchorRaw : '',
      endsOn: isValidIsoDay(endsRaw) ? endsRaw : '',
      skippedDates, dayOfMonth
    };
  }
  // Kemunculan terjadwal pertama >= notBefore (menghormati endsOn;
  // skip dihormati kecuali opts.ignoreSkip). null bila tidak ada /
  // jadwal tidak punya acuan yang dibutuhkan (interval>1 bulanan
  // atau mingguan/tahunan tanpa anchorDate — fase tidak ditebak).
  function nextRecurringOccurrence(rec, notBefore, opts) {
    const rule = normalizeRecurringRule(rec);
    const floor = isValidIsoDay(notBefore) ? String(notBefore).slice(0, 10) : '';
    if (!floor) return null;
    const ignoreSkip = Boolean(opts && opts.ignoreSkip);
    const skipped = new Set(rule.skippedDates);
    let cursor = floor;
    for (let guard = 0; guard < 600; guard += 1) {
      let candidate = null;
      if (rule.frequency === 'monthly' && rule.intervalCount === 1 && !rule.anchorDate) {
        // Jalur klasik: tanggal dayOfMonth tiap bulan (jadwal lama).
        const y = Number(cursor.slice(0, 4)); const m = Number(cursor.slice(5, 7));
        const inMonth = (yy, mm) => yy + '-' + String(mm).padStart(2, '0') + '-' +
          String(Math.min(rule.dayOfMonth, daysInMonth(yy, mm))).padStart(2, '0');
        const thisMonth = inMonth(y, m);
        candidate = thisMonth >= cursor ? thisMonth
          : inMonth(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1);
      } else {
        if (!rule.anchorDate) return null;
        if (cursor <= rule.anchorDate) {
          candidate = rule.anchorDate;
        } else if (rule.frequency === 'weekly') {
          const step = 7 * rule.intervalCount;
          const diff = Math.round((isoDayMs(cursor) - isoDayMs(rule.anchorDate)) / 86400000);
          candidate = addDaysIsoDay(rule.anchorDate, Math.ceil(diff / step) * step);
        } else {
          const stepMonths = rule.frequency === 'yearly' ? 12 * rule.intervalCount : rule.intervalCount;
          const anchorIdx = Number(rule.anchorDate.slice(0, 4)) * 12 + Number(rule.anchorDate.slice(5, 7)) - 1;
          const cursorIdx = Number(cursor.slice(0, 4)) * 12 + Number(cursor.slice(5, 7)) - 1;
          let k = Math.max(0, Math.floor((cursorIdx - anchorIdx) / stepMonths));
          candidate = addMonthsClamped(rule.anchorDate, k * stepMonths);
          while (candidate < cursor) { k += 1; candidate = addMonthsClamped(rule.anchorDate, k * stepMonths); }
        }
      }
      if (!candidate) return null;
      if (rule.endsOn && candidate > rule.endsOn) return null;
      if (ignoreSkip || !skipped.has(candidate)) return candidate;
      cursor = addDaysIsoDay(candidate, 1);
    }
    return null;
  }
  function recurringOccurrencesBetween(rec, start, end, opts) {
    const out = [];
    if (!isValidIsoDay(start) || !isValidIsoDay(end) || start > end) return out;
    let cursor = String(start).slice(0, 10);
    for (let guard = 0; guard < 400; guard += 1) {
      const next = nextRecurringOccurrence(rec, cursor, opts);
      if (!next || next > end) break;
      out.push(next);
      cursor = addDaysIsoDay(next, 1);
    }
    return out;
  }
  // Kemunculan terakhir yang benar-benar akan jalan (bukan skip)
  // bila ada tanggal berakhir; null bila tanpa endsOn / tidak ada.
  function lastRecurringOccurrence(rec) {
    const rule = normalizeRecurringRule(rec);
    if (!rule.endsOn) return null;
    let windowStart = addDaysIsoDay(rule.endsOn, -800);
    if (rule.anchorDate && rule.anchorDate > windowStart) windowStart = rule.anchorDate;
    const all = recurringOccurrencesBetween(rec, windowStart, rule.endsOn);
    return all.length ? all[all.length - 1] : null;
  }
  function recurringIntervalLabel(rec) {
    const rule = normalizeRecurringRule(rec);
    const n = rule.intervalCount;
    if (rule.frequency === 'weekly') return n === 1 ? 'Mingguan' : 'Setiap ' + n + ' minggu';
    if (rule.frequency === 'yearly') return n === 1 ? 'Tahunan' : 'Setiap ' + n + ' tahun';
    return n === 1 ? 'Bulanan' : 'Setiap ' + n + ' bulan';
  }

  // --- Rekomendasi kandidat recurring dari pola data pengguna ---
  // Murni klien-side atas transaksi yang SUDAH dimuat milik pengguna
  // itu sendiri; tidak ada data yang dikirim ke mana pun. Ambang
  // sengaja ketat (audit agency-agents: false positive lebih buruk
  // daripada melewatkan pola): >=3 kemunculan tanggal berbeda,
  // jarak antar-kemunculan konsisten dengan satu irama yang dikenal
  // (1-4 minggu / 1,2,3,6,12 bulan), nominal rapat di sekitar
  // median, dan kemunculan terakhir masih segar relatif iramanya.
  function normalizePatternNote(note) {
    return String(note || '')
      .replace(/\(rutin\)\s*$/i, '')
      .toLocaleLowerCase()
      .replace(/[0-9]+/g, ' ')
      .replace(/[^a-zà-ÿ\s]/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }
  function medianOf(values) {
    const sorted = values.slice().sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }
  function detectRecurringCandidates(transactions, recurringList, options) {
    const opts = options && typeof options === 'object' ? options : {};
    const today = isValidIsoDay(opts.today) ? String(opts.today).slice(0, 10) : formatDate(new Date());
    const dismissed = new Set(Array.isArray(opts.dismissedKeys) ? opts.dismissedKeys.map(String) : []);
    const limit = Math.max(1, Math.min(10, Math.trunc(Number(opts.limit) || 3)));
    const groups = new Map();
    (Array.isArray(transactions) ? transactions : []).forEach((tx) => {
      if (!tx || (tx.tipe !== 'Pengeluaran' && tx.tipe !== 'Pemasukan')) return;
      // Rekomendasi jadwal rutin berbasis Rupiah: pola valas tidak
      // boleh membentuk kandidat recurring IDR.
      if (!isIdrTx(tx, opts.wallets)) return;
      const tanggal = String(tx.tanggal || '').slice(0, 10);
      const nominal = Number(tx.nominal) || 0;
      const kategori = cleanCategoryLabel(tx.kategori);
      if (!isValidIsoDay(tanggal) || tanggal > today || nominal <= 0 || !kategori) return;
      // Bukan pola jadwal: transfer, utang/piutang, split/reimburse,
      // dan hasil posting recurring itu sendiri.
      if (isNonFlowCategory(kategori) || /^transfer\b/i.test(kategori)) return;
      if (tx.splitGroupId || tx.split_group_id || tx.transferId || tx.isTransfer) return;
      const source = String(tx.source || '').toLowerCase();
      if (['recurring', 'transfer', 'split', 'reimburse'].includes(source)) return;
      const noteRaw = String(tx.keterangan || '');
      if (/\[reimburse\b|\[split\b/i.test(noteRaw) || /\(rutin\)\s*$/i.test(noteRaw.trim())) return;
      const noteKey = normalizePatternNote(noteRaw);
      const key = tx.tipe + '|' + normalizeCategoryKey(kategori) + '|' + noteKey;
      if (!groups.has(key)) groups.set(key, { key, tipe: tx.tipe, kategori, noteKey, items: [] });
      groups.get(key).items.push({ tanggal, nominal, keterangan: noteRaw.trim() });
    });
    const existing = (Array.isArray(recurringList) ? recurringList : []).map((r) => ({
      tipe: r && r.tipe,
      kategoriKey: normalizeCategoryKey(r && r.kategori),
      noteKey: normalizePatternNote(r && r.keterangan),
      nominal: Number(r && r.nominal) || 0
    }));
    const candidates = [];
    groups.forEach((group) => {
      if (dismissed.has(group.key)) return;
      // Satu kemunculan per tanggal (duplikat hari sama tidak
      // menggelembungkan hitungan pola).
      const byDate = new Map();
      group.items.forEach((it) => { if (!byDate.has(it.tanggal)) byDate.set(it.tanggal, it); });
      const items = Array.from(byDate.values()).sort((a, b) => (a.tanggal < b.tanggal ? -1 : 1));
      if (items.length < 3) return;
      const gaps = [];
      for (let i = 1; i < items.length; i += 1) {
        gaps.push(Math.round((isoDayMs(items[i].tanggal) - isoDayMs(items[i - 1].tanggal)) / 86400000));
      }
      const medianGap = medianOf(gaps);
      // Klasifikasi irama: mingguan 1-4 atau bulanan 1/2/3/6/12.
      let frequency = null; let intervalCount = 1; let expectedGap = 0;
      const weekN = Math.round(medianGap / 7);
      if (weekN >= 1 && weekN <= 4 && Math.abs(medianGap - weekN * 7) <= 2) {
        frequency = 'weekly'; intervalCount = weekN; expectedGap = weekN * 7;
      } else {
        const monthOptions = [1, 2, 3, 6, 12];
        const monthN = monthOptions.reduce((best, n) =>
          Math.abs(medianGap - n * 30.4375) < Math.abs(medianGap - best * 30.4375) ? n : best, 1);
        if (Math.abs(medianGap - monthN * 30.4375) <= Math.max(5, monthN * 30.4375 * 0.16)) {
          frequency = 'monthly'; intervalCount = monthN; expectedGap = monthN * 30.4375;
        }
      }
      if (!frequency) return;
      const gapTol = Math.max(4, expectedGap * 0.22);
      if (!gaps.every((g) => Math.abs(g - expectedGap) <= gapTol)) return;
      // Tanpa catatan pembeda, kategori saja terlalu umum (mis.
      // "Makan"): wajib irama >= bulanan dan nominal sangat rapat.
      const nominals = items.map((it) => it.nominal);
      const medianNominal = medianOf(nominals);
      const nominalTol = group.noteKey ? Math.max(medianNominal * 0.2, 5000) : Math.max(medianNominal * 0.05, 1000);
      const within = nominals.filter((n) => Math.abs(n - medianNominal) <= nominalTol).length;
      if (within < Math.ceil(items.length * 0.8)) return;
      if (!group.noteKey && frequency === 'weekly') return;
      const last = items[items.length - 1];
      const ageDays = Math.round((isoDayMs(today) - isoDayMs(last.tanggal)) / 86400000);
      // Pola yang sudah lama berhenti tidak direkomendasikan.
      if (ageDays > expectedGap * 1.6 + 14) return;
      // Sudah jadi jadwal recurring? (kategori+catatan sama, atau
      // kategori sama dengan nominal mirip) — jangan tawarkan lagi.
      const already = existing.some((r) => r.tipe === group.tipe &&
        r.kategoriKey === normalizeCategoryKey(group.kategori) &&
        ((group.noteKey && r.noteKey === group.noteKey) ||
          (r.nominal > 0 && Math.abs(r.nominal - medianNominal) <= Math.max(medianNominal * 0.2, 5000))));
      if (already) return;
      const nextDate = frequency === 'weekly'
        ? addDaysIsoDay(last.tanggal, intervalCount * 7)
        : addMonthsClamped(last.tanggal, intervalCount);
      const displayNote = items.map((it) => it.keterangan).filter(Boolean).pop() || '';
      candidates.push({
        key: group.key,
        tipe: group.tipe,
        kategori: group.kategori,
        keterangan: displayNote,
        name: displayNote || group.kategori,
        nominal: Math.round(medianNominal),
        frequency, intervalCount,
        occurrences: items.length,
        firstDate: items[0].tanggal,
        lastDate: last.tanggal,
        nextDate,
        dayOfMonth: Number(nextDate.slice(8, 10)),
        anchorDate: nextDate
      });
    });
    // Keyakinan jenuh di 4 kemunculan: pola bulanan 11x tidak
    // menenggelamkan pola 2-bulanan 4x yang sama kuatnya.
    const score = (c) => Math.min(c.occurrences, 4) * 10 + (c.intervalCount > 1 ? 15 : 0);
    candidates.sort((a, b) => score(b) - score(a) ||
      b.occurrences - a.occurrences || (a.lastDate < b.lastDate ? 1 : -1));
    return candidates.slice(0, limit);
  }

  // Simulasi per kategori dalam rupiah utuh. Hari ini ikut dihitung.
  function simulateBudgetSpend(remaining, raw, range, today) {
    if (!range || ![range.start, range.end, today].every(d => typeof d === 'string' && d.length === 10 && isValidIsoDay(d)) ||
        range.start > range.end || today > range.end) return null;
    if (typeof raw !== 'string') return null;
    const value = raw.trim();
    if (value && !/^(?:\d+|\d{1,3}(?:\.\d{3})+)$/.test(value)) return null;
    const amount = Number(value.replace(/\./g, ''));
    const after = remaining - amount;
    if (![remaining, amount, after].every(Number.isSafeInteger)) return null;
    const start = today < range.start ? range.start : today;
    const days = 1 + (isoDayMs(range.end) - isoDayMs(start)) / 86400000;
    return { days, after, daily: Math.max(0, Math.floor(after / days)) };
  }

  const coreApi = {
    simulateBudgetSpend,
    SUPPORTED_CURRENCIES, normalizeCurrency, isSupportedCurrency, currencyDecimals, currencySymbol,
    walletCurrency, txCurrency, isIdrTx, roundMoney, formatMoney,
    normalizeManualRates, walletTotalsByCurrency, convertTotalsToIdr, impliedTransferRate, parseMoneyInput,
    normalizeCategoryKey, cleanCategoryLabel,
    reviewTotals, reviewCashFlow, parsePeriod, formatDate, shiftPeriod, getPeriodRange, isInPeriod, isDebtCategory, isArchivedDebtCategory, parseArchivedDebtCategory, isAdjustmentCategory, isNonFlowCategory, isCountableFlowTx,
    summarizePeriod, computeBudgetRollovers, computeCreditWalletSummary, resolveChartCycleCount, monthlyTrend, periodInsights, goalProgress,
    walletCashDelta, computeWalletBalances, aggregateWalletAndPeriodFlows, monthlyCashflowSeries, buildAiCashflowPayload, compareServerAggregates,
    isCreditWalletKind, creditBillsIdr, headlineTotals,
    isValidIsoDay, addDaysIsoDay, addMonthsClamped, normalizeRecurringRule, nextRecurringOccurrence,
    recurringOccurrencesBetween, lastRecurringOccurrence, recurringIntervalLabel, detectRecurringCandidates
  };
  root.FinanceAnalysisCore = coreApi;
  if (typeof module !== 'undefined' && module.exports) module.exports = coreApi;
})(typeof window !== 'undefined' ? window : globalThis);
