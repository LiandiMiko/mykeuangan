// @depends-on: error-messages.js
(function (root) {
  'use strict';

  // Gelombang 5.3 (Q10): di Node, muat helper bersama agar
  // localToday() tersedia (di browser error-messages.js sudah
  // dimuat pertama lewat build.mjs).
  if (typeof module !== 'undefined' && module.exports) {
    try { require('./error-messages.js'); } catch (_) { /* abaikan */ }
  }

  const DEFAULT_AUTO_CATEGORY_RULES = [
    { keyword: 'gofood|grabfood|shopeefood|kopi|coffee|starbucks|kfc|mcd|warteg|resto|cafe|bakso|mie|nasi|makan', category: 'Makanan', tipe: 'Pengeluaran' },
    { keyword: 'pln|listrik|pdam|air|indihome|biznet|telkomsel|xl|indosat|wifi|pulsa|paket data|bpjs|token|tagihan', category: 'Tagihan', tipe: 'Pengeluaran' },
    { keyword: 'gojek|grab|maxim|uber|bensin|pertamina|shell|spbu|tol|parkir|kereta|kai|krl|mrt|tj|transjakarta|tiket', category: 'Transportasi', tipe: 'Pengeluaran' },
    { keyword: 'tokopedia|shopee|lazada|blibli|indomaret|alfamart|superindo|hypermart|uniqlo|mall|belanja', category: 'Belanja', tipe: 'Pengeluaran' },
    { keyword: 'apotek|kimia farma|halodoc|klinik|dokter|rs|rumah sakit|obat|vitamin|lab', category: 'Kesehatan', tipe: 'Pengeluaran' },
    { keyword: 'netflix|spotify|youtube|bioskop|xxi|cgv|steam|game|gym|liburan|hotel|wisata', category: 'Hiburan', tipe: 'Pengeluaran' },
    { keyword: 'gaji|payroll|salary|thr|bonus|fee proyek|dividen|komisi|refund|cashback', category: 'Gaji', tipe: 'Pemasukan' }
  ];

  function extractTags(text) {
    const seen = new Set();
    const str = String(text || '');
    const re = /#([a-z0-9_-]{2,32})/gi;
    let m;
    while ((m = re.exec(str)) !== null) {
      seen.add('#' + m[1].toLowerCase());
    }
    return Array.from(seen);
  }

  function summarizeTags(transactions, period, payrollDay, analysisLib) {
    const rows = Array.isArray(transactions) ? transactions : [];
    const checkPeriod = period && analysisLib && typeof analysisLib.isInPeriod === 'function';
    const map = new Map();

    rows.forEach((tx) => {
      if (!tx) return;
      if (checkPeriod && !analysisLib.isInPeriod(tx.tanggal, period, payrollDay)) return;
      const tags = extractTags(tx.keterangan);
      if (!tags.length) return;
      const amt = Number(tx.nominal) || 0;
      const isInc = tx.tipe === 'Pemasukan';
      tags.forEach((tag) => {
        if (!map.has(tag)) map.set(tag, { tag, count: 0, income: 0, expense: 0, net: 0 });
        const item = map.get(tag);
        item.count += 1;
        if (isInc) item.income += amt; else item.expense += amt;
        item.net = item.income - item.expense;
      });
    });

    return Array.from(map.values())
      .sort((a, b) => (b.expense + b.income) - (a.expense + a.income) || a.tag.localeCompare(b.tag));
  }

  function resolveAlignedCategory(target, availableList) {
    const list = Array.isArray(availableList) ? availableList : [];
    const targetLower = String(target || '').trim().toLowerCase();
    if (!targetLower) return '';
    const exact = list.find((c) => String(c).trim().toLowerCase() === targetLower);
    if (exact) return exact;
    const partial = list.find((c) => String(c).trim().toLowerCase().includes(targetLower));
    return partial || (list.length ? '' : String(target || '').trim());
  }

  function escapeRegex(str) {
    return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function matchesKeywordToken(text, kw) {
    const clean = String(kw || '').trim().toLowerCase();
    return Boolean(clean) && new RegExp('(?:^|[^a-z0-9])' + escapeRegex(clean) + '(?:[^a-z0-9]|$)', 'i').test(text);
  }

  function matchRulesPool(text, tipe, rules, cats) {
    for (const rule of rules) {
      if (!rule || !rule.keyword || !rule.category || (rule.tipe && tipe && rule.tipe !== tipe)) continue;
      const parts = String(rule.keyword).toLowerCase().split('|').map((s) => s.trim()).filter(Boolean);
      if (!parts.some((kw) => matchesKeywordToken(text, kw))) continue;
      const matched = cats.length ? resolveAlignedCategory(rule.category, cats) : rule.category;
      if (matched) return matched;
    }
    return '';
  }

  // Langkah 3 Catat Cepat (F5): aturan auto-kategori TRANSPARAN
  // buatan pengguna. Deterministik, bukan AI: keterangan MENGANDUNG
  // kata kunci (case-insensitive, alternatif dipisah '|') -> kategori
  // tujuan, opsional dompet + pembatas jenis. Urutan daftar =
  // prioritas (aturan lebih atas menang); aturan nonaktif tidak
  // pernah diterapkan. Penerapan selalu mengembalikan penanda
  // (aturan mana yang menang) supaya UI bisa menampilkannya dan
  // pengguna bisa mengoreksi sebelum Simpan — aturan tidak pernah
  // mencatat transaksi sendiri.
  const CATEGORY_RULE_MAX = 50;
  function normalizeCategoryRules(list, options) {
    const strict = Boolean(options && options.strict);
    const errors = [];
    if (!Array.isArray(list)) {
      return { rules: [], errors: strict ? ['Daftar aturan tidak valid.'] : [] };
    }
    if (list.length > CATEGORY_RULE_MAX) {
      errors.push(`Maksimal ${CATEGORY_RULE_MAX} aturan. Hapus aturan lama dulu.`);
      if (!strict) list = list.slice(0, CATEGORY_RULE_MAX);
    }
    const seenIds = new Set();
    const rules = [];
    list.forEach((raw, i) => {
      const at = `Aturan ke-${i + 1}`;
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        errors.push(`${at} tidak valid.`);
        return;
      }
      // Format lama localStorage {keyword, category, tipe} diterima
      // apa adanya (migrasi) dan diubah ke bentuk baru.
      const keyword = String(raw.keyword || '').trim().replace(/\s+/g, ' ').slice(0, 120);
      const parts = keyword.split('|').map((x) => x.trim()).filter(Boolean);
      if (!parts.length || parts.some((x) => x.length < 2)) {
        errors.push(`${at} kata kuncinya belum valid (minimal 2 huruf per kata kunci).`);
        return;
      }
      if (parts.length > 8) {
        errors.push(`${at} kata kuncinya terlalu banyak (maksimal 8, dipisah |).`);
        return;
      }
      const kategori = String(raw.kategori || raw.category || '').trim().slice(0, 80);
      if (!kategori) { errors.push(`${at} ("${keyword}") belum punya kategori tujuan.`); return; }
      let tipe = '';
      if (raw.tipe !== undefined && raw.tipe !== null && String(raw.tipe).trim() !== '') {
        if (raw.tipe === 'Pemasukan' || raw.tipe === 'Pengeluaran') tipe = raw.tipe;
        else { errors.push(`${at} ("${keyword}") jenisnya tidak valid.`); return; }
      }
      let id = String(raw.id || '').trim().slice(0, 64);
      if (!/^[A-Za-z0-9_-]+$/.test(id) || seenIds.has(id)) id = `rule-${i + 1}`;
      let suffix = 2;
      while (seenIds.has(id)) { id = `rule-${i + 1}-${suffix}`; suffix += 1; }
      seenIds.add(id);
      rules.push({
        id,
        keyword: parts.join('|'),
        kategori,
        tipe,
        walletId: String(raw.walletId || '').trim().slice(0, 64),
        active: raw.active === undefined ? true : Boolean(raw.active)
      });
    });
    return { rules, errors };
  }

  // Aturan pengguna pertama (prioritas tertinggi) yang aktif dan
  // cocok. Mengembalikan penanda lengkap, atau null.
  function matchCategoryRule(description, tipe, rules, availableCategories) {
    const text = String(description || '').toLowerCase();
    if (!text.trim()) return null;
    const cats = Array.isArray(availableCategories)
      ? availableCategories
      : (availableCategories && typeof availableCategories === 'object'
        ? (tipe === 'Pemasukan' ? availableCategories.pemasukan : availableCategories.pengeluaran) || []
        : []);
    const clean = normalizeCategoryRules(rules).rules;
    for (let i = 0; i < clean.length; i += 1) {
      const rule = clean[i];
      if (!rule.active) continue;
      if (rule.tipe && tipe && rule.tipe !== tipe) continue;
      const hit = rule.keyword.split('|').find((kw) => text.includes(kw.toLowerCase()));
      if (!hit) continue;
      const kategori = cats.length ? resolveAlignedCategory(rule.kategori, cats) : rule.kategori;
      if (!kategori) continue;
      return {
        source: 'rule', rule, ruleId: rule.id, priority: i + 1,
        matchedKeyword: hit, kategori, walletId: rule.walletId || '', tipe: rule.tipe || ''
      };
    }
    return null;
  }

  // Penjelasan lengkap asal kategori: aturan pengguna menang, lalu
  // nama kategori yang disebut persis, lalu aturan bawaan aplikasi.
  // UI memakai ini untuk penanda jujur di pratinjau impor/OCR/kilat.
  function explainAutoCategory(description, tipe, customRules, availableCategories) {
    const text = String(description || '').toLowerCase();
    if (!text.trim()) return { kategori: '', source: '', matchedKeyword: '', rule: null, walletId: '' };
    const cats = Array.isArray(availableCategories)
      ? availableCategories
      : (availableCategories && typeof availableCategories === 'object'
        ? (tipe === 'Pemasukan' ? availableCategories.pemasukan : availableCategories.pengeluaran) || []
        : []);
    const userHit = matchCategoryRule(description, tipe, customRules, cats);
    if (userHit) return userHit;
    const direct = matchDirectUserCategory(text, cats);
    if (direct) {
      return { kategori: direct, source: 'category-name', matchedKeyword: direct, rule: null, walletId: '' };
    }
    for (const rule of DEFAULT_AUTO_CATEGORY_RULES) {
      if (rule.tipe && tipe && rule.tipe !== tipe) continue;
      const parts = String(rule.keyword).toLowerCase().split('|').map((x) => x.trim()).filter(Boolean);
      const hit = parts.find((kw) => matchesKeywordToken(text, kw));
      if (!hit) continue;
      const kategori = cats.length ? resolveAlignedCategory(rule.category, cats) : rule.category;
      if (kategori) {
        return { kategori, source: 'builtin', matchedKeyword: hit, rule: null, walletId: '' };
      }
    }
    return { kategori: '', source: '', matchedKeyword: '', rule: null, walletId: '' };
  }

  // Usulan aturan dari kebiasaan pengguna SENDIRI: keterangan sama
  // tercatat >=2x dengan kategori+jenis yang selalu sama, dan belum
  // ada aturan aktif yang menutupinya. Hanya usulan — menjadi
  // aturan sesudah pengguna menekan tombolnya sendiri.
  function suggestCategoryRules(transactions, existingRules, maxCount) {
    const limit = Math.max(1, Number(maxCount) || 4);
    const groups = new Map();
    (Array.isArray(transactions) ? transactions : []).forEach((tx) => {
      if (!tx || !tx.kategori) return;
      const cat = String(tx.kategori);
      if (cat.startsWith('Utang') || cat.startsWith('Piutang')) return;
      const note = String(tx.keterangan || '').trim().replace(/\s+/g, ' ');
      if (note.length < 3 || note.length > 40) return;
      const key = `${tx.tipe}|${note.toLowerCase()}`;
      if (!groups.has(key)) {
        groups.set(key, { keyword: note, tipe: tx.tipe, kategori: cat, count: 0, consistent: true, walletId: String(tx.walletId || ''), sameWallet: true });
      }
      const g = groups.get(key);
      g.count += 1;
      if (g.kategori.toLowerCase() !== cat.toLowerCase()) g.consistent = false;
      if (g.walletId !== String(tx.walletId || '')) g.sameWallet = false;
    });
    return Array.from(groups.values())
      .filter((g) => g.count >= 2 && g.consistent)
      .filter((g) => !matchCategoryRule(g.keyword, g.tipe, existingRules, []))
      .sort((a, b) => b.count - a.count || a.keyword.localeCompare(b.keyword))
      .slice(0, limit)
      .map((g) => ({
        keyword: g.keyword, kategori: g.kategori, tipe: g.tipe,
        walletId: g.sameWallet ? g.walletId : '', count: g.count
      }));
  }

  function matchDirectUserCategory(text, cats) {
    const sorted = cats
      .filter((c) => { const k = String(c || '').trim().toLowerCase(); return k && k !== 'lainnya'; })
      .sort((a, b) => String(b).trim().length - String(a).trim().length);
    return sorted.find((c) => matchesKeywordToken(text, String(c).trim())) || '';
  }

  function applyAutoCategoryRules(description, tipe, customRules, availableCategories) {
    return explainAutoCategory(description, tipe, customRules, availableCategories).kategori;
  }

  function parseQuickAmountToken(rawStr) {
    const unitMatch = /(?:^|\s)(\+?)\s*(?:rp\.?\s*)?(\d+(?:[.,]\d+)?)\s*(rb|ribu|k|jt|juta|m)\b/i.exec(rawStr);
    if (unitMatch) {
      const val = Number(unitMatch[2].replace(',', '.'));
      const unit = unitMatch[3].toLowerCase();
      const mult = (unit === 'jt' || unit === 'juta' || unit === 'm') ? 1000000 : 1000;
      return { amount: Math.round(val * mult), token: unitMatch[0], hasPlus: unitMatch[1] === '+' };
    }
    const plainMatch = /(?:^|\s)(\+?)\s*(?:rp\.?\s*)?(\d{1,3}(?:[.,]\d{3})+|\d{3,9})(?=\s|$)/i.exec(rawStr);
    if (plainMatch) {
      const digits = Number(plainMatch[2].replace(/[.,]/g, ''));
      return { amount: Math.round(digits), token: plainMatch[0], hasPlus: plainMatch[1] === '+' };
    }
    return { amount: 0, token: '', hasPlus: false };
  }

  function matchWalletFromText(text, wallets) {
    const list = Array.isArray(wallets) ? wallets : [];
    if (!list.length) return { walletId: '', walletName: '', matchedToken: '' };
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    for (const w of list) {
      const fullLower = String(w.name || '').trim().toLowerCase();
      const shortWord = fullLower.split(/[\s(/]+/)[0];
      const hit = words.find((tok) => tok.length >= 2 && (tok === fullLower || tok === shortWord));
      if (hit) return { walletId: String(w.id || ''), walletName: w.name, matchedToken: hit };
    }
    return { walletId: String(list[0].id || ''), walletName: String(list[0].name || ''), matchedToken: '' };
  }

  function parseQuickTxInput(text, categories, wallets, customRules, todayStr) {
    const raw = String(text || '').trim();
    const { amount, token, hasPlus } = parseQuickAmountToken(raw);
    const tipe = (hasPlus || /(?:^|\s)(\+|gaji|bonus|thr|dividen|refund|terima|masuk)(?=\s|$)/i.test(raw))
      ? 'Pemasukan'
      : 'Pengeluaran';

    let cleaned = token ? raw.replace(token, ' ') : raw;
    const walletMatch = matchWalletFromText(cleaned, wallets);
    if (walletMatch.matchedToken) {
      cleaned = cleaned.replace(new RegExp('\\b' + walletMatch.matchedToken.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i'), ' ');
    }
    cleaned = cleaned.replace(/\s+/g, ' ').trim();

    const catsObj = categories && typeof categories === 'object' ? categories : {};
    const catList = Array.isArray(tipe === 'Pemasukan' ? catsObj.pemasukan : catsObj.pengeluaran)
      ? (tipe === 'Pemasukan' ? catsObj.pemasukan : catsObj.pengeluaran)
      : [];

    // Langkah 3: penanda asal kategori + dompet aturan. Dompet yang
    // disebut eksplisit di teks menang atas dompet aturan; dompet
    // aturan hanya mengisi bila pengguna tidak menyebut dompet.
    const explained = explainAutoCategory(cleaned || raw, tipe, customRules, catList);
    const kategori = explained.kategori ||
      (catList.find((c) => String(c).trim().toLowerCase() === 'lainnya') || catList[0] || 'Lainnya');
    let walletId = walletMatch.walletId;
    let walletName = walletMatch.walletName;
    let walletFromRule = false;
    if (!walletMatch.matchedToken && explained.walletId) {
      const ruleWallet = (Array.isArray(wallets) ? wallets : [])
        .find((w) => String(w.id) === String(explained.walletId));
      if (ruleWallet) {
        walletId = String(ruleWallet.id);
        walletName = ruleWallet.name;
        walletFromRule = true;
      }
    }

    const tags = extractTags(raw);
    return {
      valid: Number.isFinite(amount) && amount > 0 && Boolean(cleaned || kategori),
      tipe,
      nominal: amount,
      kategori,
      walletId,
      walletName,
      ruleInfo: explained.source ? {
        source: explained.source,
        matchedKeyword: explained.matchedKeyword,
        kategori: explained.kategori,
        walletFromRule,
        ruleId: explained.ruleId || ''
      } : null,
      keterangan: cleaned || kategori,
      tags,
      // Gelombang 5.3 (Q10): tanggal hari ini lokal bersama —
      // JANGAN fallback ke toISOString() (UTC, geser hari di WIB).
      tanggal: /^\d{4}-\d{2}-\d{2}$/.test(String(todayStr || '')) ? String(todayStr).slice(0, 10) : localToday()
    };
  }

  // Langkah 2 gelombang Catat Cepat (10 Des 2026): saran dari pola
  // pengguna SENDIRI — grup = jenis+kategori+keterangan+dompet yang
  // berulang; nominal yang ditawarkan = nominal TERAKHIR (tanggal
  // terbaru), bukan rata-rata/tebakan. Pemanggil menyaring count>=2
  // untuk chip saran; fungsi ini tetap mengembalikan semua grup.
  function buildFrequentTemplates(transactions, maxCount) {
    const limit = Math.max(1, Number(maxCount) || 6);
    const list = Array.isArray(transactions) ? transactions : [];
    const groups = new Map();

    list.forEach((tx, idx) => {
      if (!tx || !tx.kategori || !(Number(tx.nominal) > 0)) return;
      const cat = String(tx.kategori);
      if (cat.startsWith('Utang') || cat.startsWith('Piutang')) return;
      const note = String(tx.keterangan || '').trim();
      const walletId = String(tx.walletId || '');
      const key = `${tx.tipe}|${cat.toLowerCase()}|${note.toLowerCase()}|${walletId}`;
      const tanggal = String(tx.tanggal || '').slice(0, 10);
      if (!groups.has(key)) {
        groups.set(key, {
          label: note || cat,
          tipe: tx.tipe,
          kategori: cat,
          nominal: Number(tx.nominal),
          keterangan: note,
          walletId,
          count: 0,
          lastTanggal: tanggal,
          lastIdx: idx
        });
      }
      const g = groups.get(key);
      g.count += 1;
      if (tanggal > g.lastTanggal || (tanggal === g.lastTanggal && idx > g.lastIdx)) {
        g.nominal = Number(tx.nominal);
        g.lastTanggal = tanggal;
        g.lastIdx = idx;
      }
    });

    return Array.from(groups.values())
      .sort((a, b) => b.count - a.count || String(b.lastTanggal).localeCompare(String(a.lastTanggal)) || a.nominal - b.nominal)
      .slice(0, limit)
      .map(({ lastTanggal, lastIdx, ...rest }) => rest);
  }

  // Normalisasi template transaksi tersimpan (satu sumber kebenaran:
  // dipakai UI, handler settings server, demo, dan backup/restore).
  // nominal null = "isi saat mencatat" (chip membuka form terisi).
  // Mode strict mengumpulkan alasan penolakan per entri (handler
  // server menolak, bukan membuang diam-diam); mode longgar membuang
  // entri rusak saat membaca settings lama.
  const QUICK_TEMPLATE_MAX = 24;
  const QUICK_TEMPLATE_MAX_NOMINAL = 999999999999.99;
  function normalizeQuickTemplates(list, options) {
    const strict = Boolean(options && options.strict);
    const errors = [];
    if (!Array.isArray(list)) {
      return { templates: [], errors: strict ? ['Daftar template tidak valid.'] : [] };
    }
    if (list.length > QUICK_TEMPLATE_MAX) {
      errors.push(`Maksimal ${QUICK_TEMPLATE_MAX} template. Hapus template lama dulu.`);
      if (!strict) list = list.slice(0, QUICK_TEMPLATE_MAX);
    }
    const seenIds = new Set();
    const templates = [];
    list.forEach((raw, i) => {
      const at = `Template ke-${i + 1}`;
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        errors.push(`${at} tidak valid.`);
        return;
      }
      const label = String(raw.label || '').trim().slice(0, 60);
      if (!label) { errors.push(`${at} belum punya nama.`); return; }
      const tipe = raw.tipe === 'Pemasukan' ? 'Pemasukan' : (raw.tipe === 'Pengeluaran' ? 'Pengeluaran' : null);
      if (!tipe) { errors.push(`${at} ("${label}") jenisnya tidak valid.`); return; }
      const kategori = String(raw.kategori || '').trim().slice(0, 80) || 'Lainnya';
      let nominal = null;
      if (raw.nominal !== null && raw.nominal !== undefined && raw.nominal !== '' && Number(raw.nominal) !== 0) {
        nominal = Number(raw.nominal);
        if (!Number.isFinite(nominal) || nominal <= 0 || nominal > QUICK_TEMPLATE_MAX_NOMINAL) {
          errors.push(`${at} ("${label}") nominalnya tidak valid.`);
          return;
        }
        nominal = Math.round(nominal * 100) / 100;
      }
      let id = String(raw.id || '').trim().slice(0, 64);
      if (!/^[A-Za-z0-9_-]+$/.test(id) || seenIds.has(id)) id = `tpl-${i + 1}`;
      let suffix = 2;
      while (seenIds.has(id)) { id = `tpl-${i + 1}-${suffix}`; suffix += 1; }
      seenIds.add(id);
      templates.push({
        id,
        label,
        tipe,
        kategori,
        nominal,
        keterangan: String(raw.keterangan || '').trim().slice(0, 200),
        walletId: String(raw.walletId || '').trim().slice(0, 64),
        pinned: Boolean(raw.pinned)
      });
    });
    return { templates, errors };
  }

  // Urutan tampil chip: yang dipin dulu, sisanya urutan simpan
  // pengguna (tombol naik/turun di modal pengelolaan).
  function sortQuickTemplates(list) {
    return (Array.isArray(list) ? list.slice() : [])
      .map((tpl, i) => ({ tpl, i }))
      .sort((a, b) => (Number(Boolean(b.tpl.pinned)) - Number(Boolean(a.tpl.pinned))) || (a.i - b.i))
      .map((x) => x.tpl);
  }

  function computePeriodIncome(transactions, period, payrollDay, analysisLib) {
    return (Array.isArray(transactions) ? transactions : []).reduce((total, tx) => {
      const cat = String((tx && tx.kategori) || '');
      if (!tx || tx.tipe !== 'Pemasukan' || cat.startsWith('Utang') || cat.startsWith('Piutang')) return total;
      if (!analysisLib.isInPeriod(tx.tanggal, period, payrollDay)) return total;
      return total + (Number(tx.nominal) || 0);
    }, 0);
  }

  function pickCategoryLabel(existing, candidate) {
    const clean = String(candidate || '').trim();
    if (!clean) return existing || '';
    if (!existing) return clean;
    if (existing === existing.toLocaleLowerCase() && clean !== clean.toLocaleLowerCase()) return clean;
    return existing;
  }

  function computeAnnualRecap(transactions, budgets, year, payrollDay, analysisLib) {
    const targetYear = String(year || new Date().getFullYear()).slice(0, 4);
    const months = [];
    const catTotals = new Map();
    const catLabels = new Map();
    let totalIncome = 0;
    let totalExpense = 0;
    let txCount = 0;

    for (let m = 1; m <= 12; m += 1) {
      const period = `${targetYear}-${String(m).padStart(2, '0')}`;
      const sum = analysisLib.summarizePeriod(budgets || [], transactions || [], period, payrollDay);
      const income = computePeriodIncome(transactions, period, payrollDay, analysisLib);
      const net = income - sum.actualTotal;
      totalIncome += income;
      totalExpense += sum.actualTotal;
      sum.rows.forEach((r) => {
        if (r.actual <= 0) return;
        const key = String(r.category || '').trim().toLocaleLowerCase();
        catLabels.set(key, pickCategoryLabel(catLabels.get(key), r.category));
        catTotals.set(key, (catTotals.get(key) || 0) + r.actual);
      });
      const periodTxCount = (transactions || []).filter((t) => analysisLib.isInPeriod(t.tanggal, period, payrollDay)).length;
      txCount += periodTxCount;
      months.push({ period, income, expense: sum.actualTotal, net, txCount: periodTxCount });
    }

    const activeMonths = months.filter((m) => m.income > 0 || m.expense > 0);
    const bestSavingMonth = activeMonths.length
      ? activeMonths.slice().sort((a, b) => b.net - a.net)[0]
      : null;
    const highestExpenseMonth = activeMonths.length
      ? activeMonths.slice().sort((a, b) => b.expense - a.expense)[0]
      : null;
    const topCategories = Array.from(catTotals.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([catKey, amount]) => ({
        category: catLabels.get(catKey) || catKey,
        amount,
        sharePct: totalExpense > 0 ? Number(((amount / totalExpense) * 100).toFixed(1)) : 0
      }));

    return {
      year: targetYear,
      totalIncome,
      totalExpense,
      netSavings: totalIncome - totalExpense,
      savingsRatePct: totalIncome > 0 ? Number((((totalIncome - totalExpense) / totalIncome) * 100).toFixed(1)) : 0,
      txCount,
      months,
      bestSavingMonth,
      highestExpenseMonth,
      topCategories
    };
  }

  function compareTwoPeriods(transactions, budgets, periodA, periodB, payrollDay, analysisLib) {
    const sumA = analysisLib.summarizePeriod(budgets || [], transactions || [], periodA, payrollDay);
    const sumB = analysisLib.summarizePeriod(budgets || [], transactions || [], periodB, payrollDay);
    const incomeA = computePeriodIncome(transactions, periodA, payrollDay, analysisLib);
    const incomeB = computePeriodIncome(transactions, periodB, payrollDay, analysisLib);
    const mapA = new Map();
    const mapB = new Map();
    const labels = new Map();
    const collectRows = (rows, target) => {
      rows.forEach((r) => {
        const key = String(r.category || '').trim().toLocaleLowerCase();
        labels.set(key, pickCategoryLabel(labels.get(key), r.category));
        target.set(key, (target.get(key) || 0) + (Number(r.actual) || 0));
      });
    };
    collectRows(sumA.rows, mapA);
    collectRows(sumB.rows, mapB);
    const cats = Array.from(new Set([...mapA.keys(), ...mapB.keys()]));

    const categories = cats.map((key) => {
      const amountA = mapA.get(key) || 0;
      const amountB = mapB.get(key) || 0;
      const delta = amountB - amountA;
      const deltaPct = amountA > 0 ? Number(((delta / amountA) * 100).toFixed(1)) : null;
      return { category: labels.get(key) || key, amountA, amountB, delta, deltaPct };
    }).filter((row) => row.amountA > 0 || row.amountB > 0)
      .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));

    return {
      periodA, periodB, incomeA, incomeB,
      expenseA: sumA.actualTotal, expenseB: sumB.actualTotal,
      netA: incomeA - sumA.actualTotal, netB: incomeB - sumB.actualTotal,
      categories
    };
  }

  function simulateDebtPayoff(debts, extraMonthlyBudget, strategy) {
    const mode = strategy === 'avalanche' ? 'avalanche' : 'snowball';
    const items = (Array.isArray(debts) ? debts : [])
      .map((d) => ({
        name: String(d.name || 'Utang'),
        balance: Math.max(0, Number(d.balance) || 0),
        rate: Math.max(0, Number(d.annualRatePct) || 0),
        minPayment: Math.max(0, Number(d.minPayment) || 0)
      }))
      .filter((d) => d.balance > 0);

    if (!items.length) return { strategy: mode, months: 0, totalPaid: 0, totalInterest: 0, payoffOrder: [], capped: false };

    items.sort((a, b) => mode === 'avalanche'
      ? (b.rate - a.rate) || (b.balance - a.balance)
      : (a.balance - b.balance) || (b.rate - a.rate));

    const extra = Math.max(0, Number(extraMonthlyBudget) || 0);
    let months = 0;
    let totalPaid = 0;
    let totalInterest = 0;
    const payoffOrder = [];

    while (items.some((d) => d.balance > 0) && months < 600) {
      months += 1;
      let pool = extra;
      items.forEach((d) => {
        if (d.balance <= 0) return;
        const interest = d.balance * (d.rate / 100 / 12);
        totalInterest += interest;
        d.balance += interest;
        const baseMin = d.minPayment > 0 ? d.minPayment : Math.max(50000, d.balance * 0.03);
        const pay = Math.min(d.balance, baseMin);
        d.balance -= pay;
        totalPaid += pay;
        if (baseMin > pay) pool += (baseMin - pay);
        if (d.balance <= 0.01) { d.balance = 0; payoffOrder.push({ name: d.name, month: months }); }
      });
      for (const d of items) {
        if (d.balance <= 0 || pool <= 0) continue;
        const addPay = Math.min(d.balance, pool);
        d.balance -= addPay;
        pool -= addPay;
        totalPaid += addPay;
        if (d.balance <= 0.01) { d.balance = 0; payoffOrder.push({ name: d.name, month: months }); }
      }
    }
    return {
      strategy: mode,
      months,
      totalPaid: Math.round(totalPaid),
      totalInterest: Math.round(totalInterest),
      payoffOrder,
      capped: items.some((d) => d.balance > 0)
    };
  }

  function simulateCompoundGrowth(initial, monthlyContrib, annualRatePct, years) {
    const start = Math.max(0, Number(initial) || 0);
    const monthly = Math.max(0, Number(monthlyContrib) || 0);
    const annualRate = Math.max(0, Number(annualRatePct) || 0);
    const horizon = Math.max(1, Math.min(50, Math.round(Number(years) || 1)));
    const r = annualRate / 100 / 12;

    let balance = start;
    const yearlyPoints = [];
    for (let y = 1; y <= horizon; y += 1) {
      for (let m = 0; m < 12; m += 1) {
        balance = (balance * (1 + r)) + monthly;
      }
      const contributed = start + (monthly * 12 * y);
      yearlyPoints.push({ year: y, balance: Math.round(balance), contributed: Math.round(contributed) });
    }
    const finalValue = Math.round(balance);
    const totalContributed = Math.round(start + (monthly * 12 * horizon));
    return { finalValue, totalContributed, totalGain: finalValue - totalContributed, yearlyPoints };
  }

  function simulateInstallmentVsCash(cashPrice, downPayment, monthlyPayment, months) {
    const cash = Math.max(0, Number(cashPrice) || 0);
    const dp = Math.max(0, Number(downPayment) || 0);
    const monthly = Math.max(0, Number(monthlyPayment) || 0);
    const count = Math.max(1, Math.round(Number(months) || 1));
    const totalInstallment = Math.round(dp + (monthly * count));
    const extraCost = totalInstallment - cash;
    const effectiveMarkupPct = cash > 0 ? Number(((extraCost / cash) * 100).toFixed(1)) : 0;
    return { cashPrice: Math.round(cash), totalInstallment, extraCost: Math.round(extraCost), effectiveMarkupPct };
  }

  function computePortfolioRebalance(segments, targetWeights) {
    const list = Array.isArray(segments) ? segments : [];
    const targets = targetWeights && typeof targetWeights === 'object' ? targetWeights : {};
    const total = list.reduce((sum, s) => sum + Math.max(0, Number(s.amount) || 0), 0);
    let targetSum = 0;

    const rows = list.map((seg) => {
      const key = String(seg.label || seg.key || 'Lainnya');
      const currentAmount = Math.max(0, Number(seg.amount) || 0);
      const currentPct = total > 0 ? Number(((currentAmount / total) * 100).toFixed(1)) : 0;
      const targetPct = Math.max(0, Number(targets[key]) || 0);
      targetSum += targetPct;
      const targetAmount = Math.round(total * (targetPct / 100));
      const deltaAmount = targetAmount - Math.round(currentAmount);
      const action = deltaAmount > 50000 ? 'Tambah' : (deltaAmount < -50000 ? 'Kurangi' : 'Seimbang');
      return { key, label: key, color: seg.color || '#64748b', currentAmount: Math.round(currentAmount), currentPct, targetPct, targetAmount, deltaAmount, action };
    });

    return { total: Math.round(total), targetSum: Number(targetSum.toFixed(1)), rows };
  }

  const api = {
    DEFAULT_AUTO_CATEGORY_RULES, extractTags, summarizeTags, applyAutoCategoryRules,
    normalizeCategoryRules, matchCategoryRule, explainAutoCategory, suggestCategoryRules,
    CATEGORY_RULE_MAX,
    parseQuickTxInput, buildFrequentTemplates, normalizeQuickTemplates, sortQuickTemplates,
    QUICK_TEMPLATE_MAX, computeAnnualRecap, compareTwoPeriods,
    simulateDebtPayoff, simulateCompoundGrowth, simulateInstallmentVsCash, computePortfolioRebalance
  };
  root.FinancePro = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
