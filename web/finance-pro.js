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

  // S3: cermin predikat core isNonFlowCategory (file ini berdiri
  // sendiri di Node): utang/piutang case-insensitive + penyesuaian.
  function isNonFlowCat(kategori) {
    const cat = String(kategori || '').trim().toLowerCase();
    return /^(utang|piutang)/.test(cat) || cat === 'penyesuaian saldo';
  }
  function isIdrTxLocal(tx, wallets) {
    const cur = String((tx && tx.currency) || '').trim().toUpperCase();
    if (cur) return cur === 'IDR';
    if (tx && tx.walletId && Array.isArray(wallets)) {
      const w = wallets.find((x) => x && String(x.id) === String(tx.walletId));
      if (w) return String(w.currency || 'IDR').trim().toUpperCase() === 'IDR';
    }
    return true;
  }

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

  // Gelombang 2 v3.28: IKON / EMOJI KATEGORI pilihan pengguna.
  // Disimpan di settings per pengguna (key 'categoryIcons', RLS
  // own-rows, tanpa migrasi — pola categoryRules/zakatSettings).
  // Bentuk: { pengeluaran: { <nama>: { icon } | { emoji } },
  //           pemasukan:   { ... } }. Ikon hanya dari daftar ini
  // (semuanya ada di subset Phosphor regular — DYNAMIC_ICONS di
  // scripts/subset-phosphor.mjs); emoji 1 karakter tampilan
  // (grafem) tanpa huruf/angka/markup. Baca longgar: entri rusak
  // dibuang; mode strict menolak dengan alasan.
  const CATEGORY_ICON_CHOICES = [
    'shopping-cart', 'shopping-bag', 'basket', 'coffee', 'hamburger', 'fork-knife', 'bowl-food', 'pizza',
    'cake', 'car', 'motorcycle', 'bus', 'train', 'airplane', 'gas-pump', 'house',
    'lightning', 'drop', 'wifi-high', 'phone', 'television', 't-shirt', 'scissors', 'heart',
    'first-aid-kit', 'pill', 'baby', 'graduation-cap', 'book-open', 'game-controller', 'film-strip', 'music-notes',
    'gift', 'hand-heart', 'mosque', 'paw-print', 'plant', 'barbell', 'wrench', 'briefcase',
    'bank', 'piggy-bank', 'coins', 'credit-card', 'wallet', 'receipt', 'tag', 'star'
  ];
  const CATEGORY_ICON_TYPES = ['pengeluaran', 'pemasukan'];
  const CATEGORY_ICON_MAX_PER_TYPE = 200;
  function cleanCategoryEmoji(raw) {
    const s = String(raw == null ? '' : raw).trim();
    if (!s || s.length > 16) return '';
    if (/[\p{L}\p{N}<>&"'`\s]/u.test(s.replace(/[\u{1F1E6}-\u{1F1FF}]/gu, ''))) return '';
    if (!/\p{Extended_Pictographic}|[\u{1F1E6}-\u{1F1FF}]/u.test(s)) return '';
    let graphemes = 0;
    if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
      for (const _ of new Intl.Segmenter('id', { granularity: 'grapheme' }).segment(s)) graphemes += 1;
    } else {
      graphemes = 1;
    }
    return graphemes === 1 ? s : '';
  }
  function normalizeCategoryIcons(raw, options) {
    const strict = Boolean(options && options.strict);
    const errors = [];
    const icons = { pengeluaran: {}, pemasukan: {} };
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      if (strict && raw !== undefined && raw !== null) errors.push('Ikon kategori tidak valid.');
      return { icons, errors };
    }
    CATEGORY_ICON_TYPES.forEach((type) => {
      const map = raw[type];
      if (map === undefined || map === null) return;
      if (typeof map !== 'object' || Array.isArray(map)) { errors.push('Ikon kategori ' + type + ' tidak valid.'); return; }
      let count = 0;
      Object.keys(map).forEach((rawName) => {
        const name = String(rawName).trim();
        const entry = map[rawName];
        if (!name || name.length > 60) { errors.push('Nama kategori ikon tidak valid.'); return; }
        if (!entry || typeof entry !== 'object') { errors.push('Ikon untuk "' + name + '" tidak valid.'); return; }
        if (count >= CATEGORY_ICON_MAX_PER_TYPE) { errors.push('Terlalu banyak ikon kategori (maks ' + CATEGORY_ICON_MAX_PER_TYPE + ').'); return; }
        if (entry.icon !== undefined && entry.icon !== null && entry.icon !== '') {
          if (CATEGORY_ICON_CHOICES.indexOf(String(entry.icon)) === -1) { errors.push('Ikon "' + String(entry.icon).slice(0, 30) + '" tidak tersedia.'); return; }
          icons[type][name] = { icon: String(entry.icon) };
          count += 1;
          return;
        }
        const emoji = cleanCategoryEmoji(entry.emoji);
        if (!emoji) { errors.push('Emoji untuk "' + name + '" harus satu emoji.'); return; }
        icons[type][name] = { emoji };
        count += 1;
      });
    });
    return { icons, errors: strict ? errors : [] };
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
      if (isNonFlowCat(cat)) return;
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
      if (isNonFlowCat(cat)) return;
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

  function computePeriodIncome(transactions, period, payrollDay, analysisLib, wallets) {
    return (Array.isArray(transactions) ? transactions : []).reduce((total, tx) => {
      if (!tx || tx.tipe !== 'Pemasukan' || isNonFlowCat(tx.kategori)) return total;
      // S3: pemasukan valas tidak dijumlahkan sebagai rupiah; core
      // (bila diteruskan pemanggil) adalah sumber predikatnya.
      const idr = analysisLib && typeof analysisLib.isIdrTx === 'function'
        ? analysisLib.isIdrTx(tx, wallets) : isIdrTxLocal(tx, wallets);
      if (!idr) return total;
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

  function computeAnnualRecap(transactions, budgets, year, payrollDay, analysisLib, wallets) {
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
      const income = computePeriodIncome(transactions, period, payrollDay, analysisLib, wallets);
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

  function compareTwoPeriods(transactions, budgets, periodA, periodB, payrollDay, analysisLib, wallets) {
    const sumA = analysisLib.summarizePeriod(budgets || [], transactions || [], periodA, payrollDay);
    const sumB = analysisLib.summarizePeriod(budgets || [], transactions || [], periodB, payrollDay);
    const incomeA = computePeriodIncome(transactions, periodA, payrollDay, analysisLib, wallets);
    const incomeB = computePeriodIncome(transactions, periodB, payrollDay, analysisLib, wallets);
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

  // ============================================================
  // Langkah 4 Catat Cepat (F3): PELACAK LANGGANAN.
  // Pola terdeteksi = USULAN saja. Langganan hanya lahir dari
  // konfirmasi eksplisit pengguna: (a) jadwal rutin yang ditandai
  // langganan (kolom is_subscription yang sudah ada), atau
  // (b) pola transaksi yang dikonfirmasi pengguna, tersimpan di
  // settings per pengguna (key 'subscriptionTracker', RLS
  // own-rows, tanpa migrasi). Usulan yang ditolak ("Bukan
  // langganan") juga tersimpan di settings yang sama supaya tidak
  // ditawarkan lagi di perangkat mana pun. Konfirmasi TIDAK
  // membuat jadwal rutin dan TIDAK mencatat transaksi; membuat
  // jadwal tetap lewat form existing + tombol Simpan pengguna.
  // Total TIDAK pernah menjumlah mata uang berbeda: ringkasan
  // dikelompokkan per mata uang apa adanya.
  // ============================================================
  const SUBSCRIPTION_CONFIRMED_MAX = 100;
  const SUBSCRIPTION_DISMISSED_MAX = 200;
  const SUBSCRIPTION_CURRENCIES = ['IDR', 'USD', 'SGD', 'EUR', 'GBP', 'AUD', 'JPY', 'MYR', 'CNY', 'USDT', 'USDC'];
  const SUBSCRIPTION_FREQUENCIES = ['weekly', 'monthly', 'yearly'];

  function subIsValidIsoDay(value) {
    const v = String(value || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || v.startsWith('0000-')) return false;
    const [y, m, d] = v.split('-').map(Number);
    if (m < 1 || m > 12 || d < 1 || d > 31) return false;
    return new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10) === v;
  }
  function subIsoMs(v) { const [y, m, d] = String(v).slice(0, 10).split('-').map(Number); return Date.UTC(y, m - 1, d); }
  function subAddDays(v, days) { return new Date(subIsoMs(v) + days * 86400000).toISOString().slice(0, 10); }
  function subAddMonths(anchor, months) {
    const [y, m, d] = String(anchor).slice(0, 10).split('-').map(Number);
    const idx = (y * 12 + (m - 1)) + months;
    const ny = Math.floor(idx / 12); const nm = (idx % 12) + 1;
    const nd = Math.min(d, new Date(Date.UTC(ny, nm, 0)).getUTCDate());
    return ny + '-' + String(nm).padStart(2, '0') + '-' + String(nd).padStart(2, '0');
  }
  function subAdvanceDate(fromDate, frequency, intervalCount, steps) {
    const n = Math.max(1, Math.min(12, Math.trunc(Number(intervalCount) || 1)));
    const k = Math.max(0, Math.trunc(Number(steps) || 0));
    if (!subIsValidIsoDay(fromDate)) return '';
    if (frequency === 'weekly') return subAddDays(fromDate, 7 * n * k);
    if (frequency === 'yearly') return subAddMonths(fromDate, 12 * n * k);
    return subAddMonths(fromDate, n * k);
  }
  // Tanggal tagih berikut PERKIRAAN dari kemunculan terakhir pola:
  // maju selangkah demi selangkah sampai >= hari ini (pola yang
  // telat beberapa hari tidak menampilkan tanggal lampau).
  function subNextEstimatedDate(lastDate, frequency, intervalCount, today) {
    if (!subIsValidIsoDay(lastDate)) return '';
    const floor = subIsValidIsoDay(today) ? String(today).slice(0, 10) : lastDate;
    const n = Math.max(1, Math.min(12, Math.trunc(Number(intervalCount) || 1)));
    const intervalDays = frequency === 'weekly' ? 7 * n
      : frequency === 'yearly' ? 365 * n : 30 * n;
    // Tanggal perkiraan yang baru saja lewat (<=14 hari / setengah
    // interval) tetap ditampilkan apa adanya — melompat sebulan
    // menyembunyikan tagihan yang mungkin baru terpotong.
    const graceDays = Math.min(14, Math.floor(intervalDays / 2));
    let prev = '';
    for (let k = 1; k <= 60; k += 1) {
      const cand = subAdvanceDate(lastDate, frequency, intervalCount, k);
      if (cand >= floor) {
        if (prev && Math.round((subIsoMs(floor) - subIsoMs(prev)) / 86400000) <= graceDays) return prev;
        return cand;
      }
      prev = cand;
    }
    return subAdvanceDate(lastDate, frequency, intervalCount, 60);
  }
  function normalizeSubscriptionNote(note) {
    return String(note || '')
      .replace(/\(rutin\)\s*$/i, '')
      .toLocaleLowerCase()
      .replace(/[0-9]+/g, ' ')
      .replace(/[^a-zà-ÿ\s]/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }
  function subscriptionPatternKey(kategori, keterangan, currency) {
    const kat = String(kategori || '').trim().toLocaleLowerCase().replace(/\s+/g, ' ');
    const cur = SUBSCRIPTION_CURRENCIES.includes(String(currency || '').toUpperCase())
      ? String(currency).toUpperCase() : 'IDR';
    return 'pengeluaran|' + kat + '|' + normalizeSubscriptionNote(keterangan) + '|' + cur;
  }
  function subTxCurrency(tx, wallets) {
    if (tx && tx.currency && SUBSCRIPTION_CURRENCIES.includes(String(tx.currency).toUpperCase())) {
      return String(tx.currency).toUpperCase();
    }
    if (tx && tx.walletId && Array.isArray(wallets)) {
      const w = wallets.find((x) => x && String(x.id) === String(tx.walletId));
      if (w && SUBSCRIPTION_CURRENCIES.includes(String(w.currency || '').toUpperCase())) {
        return String(w.currency).toUpperCase();
      }
    }
    return 'IDR';
  }
  function subMedian(values) {
    const sorted = values.slice().sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }
  function subRoundMoney(amount, currency) {
    const decimals = (currency === 'IDR' || currency === 'JPY') ? 0 : 2;
    const f = Math.pow(10, decimals);
    return Math.round((Number(amount) || 0) * f) / f;
  }
  // Setara per bulan/tahun dari satu siklus. Mingguan x52,
  // bulanan x12/interval, tahunan x1/interval — dibagi 12 untuk
  // bulanan. Dibulatkan ke desimal mata uangnya.
  function subscriptionMonthlyEquivalent(nominal, frequency, intervalCount, currency) {
    const n = Math.max(1, Math.min(12, Math.trunc(Number(intervalCount) || 1)));
    const annualFactor = frequency === 'weekly' ? 52 / n
      : frequency === 'yearly' ? 1 / n : 12 / n;
    const annual = (Number(nominal) || 0) * annualFactor;
    return {
      monthly: subRoundMoney(annual / 12, currency),
      annual: subRoundMoney(annual, currency)
    };
  }
  // Bukti naik/turun harga dari riwayat nominal satu pola:
  // nominal terakhir vs nominal berbeda terakhir sebelumnya.
  // Ambang 1% supaya goyangan kecil (mis. kurs) tidak jadi badge.
  function subscriptionPriceChange(items) {
    const sorted = (Array.isArray(items) ? items : [])
      .filter((it) => it && subIsValidIsoDay(it.tanggal) && Number(it.nominal) > 0)
      .slice().sort((a, b) => (a.tanggal < b.tanggal ? -1 : a.tanggal > b.tanggal ? 1 : 0));
    if (sorted.length < 2) return null;
    const last = sorted[sorted.length - 1];
    const toNominal = Number(last.nominal);
    for (let i = sorted.length - 2; i >= 0; i -= 1) {
      const fromNominal = Number(sorted[i].nominal);
      if (fromNominal === toNominal) continue;
      const deltaPct = ((toNominal - fromNominal) / fromNominal) * 100;
      if (Math.abs(deltaPct) < 1) return null;
      return {
        direction: deltaPct > 0 ? 'up' : 'down',
        fromNominal, toNominal,
        fromDate: String(sorted[i].tanggal).slice(0, 10),
        toDate: String(last.tanggal).slice(0, 10),
        deltaPct: Math.round(deltaPct * 10) / 10
      };
    }
    return null;
  }
  function subPrevDistinctNominal(items) {
    const sorted = (Array.isArray(items) ? items : []).slice()
      .sort((a, b) => (a.tanggal < b.tanggal ? -1 : 1));
    if (sorted.length < 2) return null;
    const lastNominal = Number(sorted[sorted.length - 1].nominal);
    for (let i = sorted.length - 2; i >= 0; i -= 1) {
      if (Number(sorted[i].nominal) !== lastNominal) return Number(sorted[i].nominal);
    }
    return null;
  }

  // Normalisasi penanda langganan tersimpan (satu sumber
  // kebenaran: UI, handler settings server, demo, backup/restore).
  function normalizeSubscriptionTracker(raw, options) {
    const strict = Boolean(options && options.strict);
    const errors = [];
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
    if (!src) {
      return {
        tracker: { confirmed: [], dismissed: [] },
        errors: strict ? ['Data penanda langganan tidak valid.'] : []
      };
    }
    const rawConfirmed = Array.isArray(src.confirmed) ? src.confirmed : [];
    const rawDismissed = Array.isArray(src.dismissed) ? src.dismissed : [];
    if (rawConfirmed.length > SUBSCRIPTION_CONFIRMED_MAX) {
      errors.push(`Maksimal ${SUBSCRIPTION_CONFIRMED_MAX} langganan terkonfirmasi. Hapus penanda lama dulu.`);
    }
    if (rawDismissed.length > SUBSCRIPTION_DISMISSED_MAX) {
      errors.push(`Maksimal ${SUBSCRIPTION_DISMISSED_MAX} usulan yang ditolak tersimpan.`);
    }
    const seenKeys = new Set();
    const confirmed = [];
    rawConfirmed.slice(0, SUBSCRIPTION_CONFIRMED_MAX).forEach((entry, i) => {
      const at = `Langganan ke-${i + 1}`;
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        errors.push(`${at} tidak valid.`); return;
      }
      const name = String(entry.name || entry.keterangan || '').trim().slice(0, 120);
      const kategori = String(entry.kategori || '').trim().slice(0, 80);
      const nominal = Number(entry.nominal);
      const currency = String(entry.currency || 'IDR').toUpperCase();
      const frequency = SUBSCRIPTION_FREQUENCIES.includes(entry.frequency) ? entry.frequency : null;
      if (!name) { errors.push(`${at} belum punya nama.`); return; }
      if (!kategori) { errors.push(`${at} ("${name}") belum punya kategori.`); return; }
      if (!Number.isFinite(nominal) || nominal <= 0 || nominal > QUICK_TEMPLATE_MAX_NOMINAL) {
        errors.push(`${at} ("${name}") nominalnya tidak valid.`); return;
      }
      if (!SUBSCRIPTION_CURRENCIES.includes(currency)) {
        errors.push(`${at} ("${name}") mata uangnya tidak didukung.`); return;
      }
      if (!frequency) { errors.push(`${at} ("${name}") siklusnya tidak valid.`); return; }
      const keterangan = String(entry.keterangan || name).trim().slice(0, 200);
      const key = String(entry.key || subscriptionPatternKey(kategori, keterangan, currency)).trim().slice(0, 240);
      if (!key || seenKeys.has(key)) {
        if (strict) errors.push(`${at} ("${name}") duplikat.`);
        return;
      }
      seenKeys.add(key);
      const prevNominal = Number(entry.prevNominal);
      confirmed.push({
        id: /^[A-Za-z0-9_-]{1,64}$/.test(String(entry.id || '')) ? String(entry.id) : 'sub-' + (i + 1),
        key, name, keterangan, kategori,
        nominal: subRoundMoney(nominal, currency),
        prevNominal: Number.isFinite(prevNominal) && prevNominal > 0 && prevNominal !== nominal
          ? subRoundMoney(prevNominal, currency) : null,
        currency, frequency,
        intervalCount: Math.max(1, Math.min(12, Math.trunc(Number(entry.intervalCount) || 1))),
        walletId: String(entry.walletId || '').trim().slice(0, 64),
        lastDate: subIsValidIsoDay(entry.lastDate) ? String(entry.lastDate).slice(0, 10) : '',
        occurrences: Math.max(0, Math.trunc(Number(entry.occurrences) || 0))
      });
    });
    const dismissed = [];
    const seenDismissed = new Set();
    rawDismissed.slice(-SUBSCRIPTION_DISMISSED_MAX).forEach((k) => {
      const key = String(k || '').trim().slice(0, 240);
      if (!key || seenDismissed.has(key) || seenKeys.has(key)) return;
      seenDismissed.add(key);
      dismissed.push(key);
    });
    return { tracker: { confirmed, dismissed }, errors };
  }

  // Kelompokkan transaksi pengeluaran per pola langganan.
  // forDetection=true membuang hasil posting recurring/transfer/
  // split/reimburse/utang (bukan bukti pola baru); riwayat harga
  // (false) tetap menghitung posting recurring sebagai bukti.
  function groupSubscriptionTransactions(transactions, wallets, forDetection) {
    const groups = new Map();
    (Array.isArray(transactions) ? transactions : []).forEach((tx) => {
      if (!tx || tx.tipe !== 'Pengeluaran') return;
      const tanggal = String(tx.tanggal || '').slice(0, 10);
      const nominal = Number(tx.nominal) || 0;
      const kategori = String(tx.kategori || '').trim();
      const keterangan = String(tx.keterangan || '').trim();
      if (!subIsValidIsoDay(tanggal) || nominal <= 0 || !kategori) return;
      if (/^(utang|piutang|transfer)\b/i.test(kategori)) return;
      if (tx.splitGroupId || tx.split_group_id || tx.transferId || tx.isTransfer) return;
      if (/\[reimburse\b|\[split\b/i.test(keterangan)) return;
      const source = String(tx.source || '').toLowerCase();
      if (['transfer', 'split', 'reimburse'].includes(source)) return;
      if (forDetection && (source === 'recurring' || /\(rutin\)\s*$/i.test(keterangan))) return;
      const noteKey = normalizeSubscriptionNote(keterangan);
      if (noteKey.length < 2) return;
      const currency = subTxCurrency(tx, wallets);
      const key = subscriptionPatternKey(kategori, keterangan, currency);
      if (!groups.has(key)) groups.set(key, { key, kategori, currency, noteKey, items: [] });
      groups.get(key).items.push({
        tanggal, nominal, keterangan,
        walletId: String(tx.walletId || '')
      });
    });
    // Satu kemunculan per tanggal; urut kronologis.
    groups.forEach((group) => {
      const byDate = new Map();
      group.items.forEach((it) => { if (!byDate.has(it.tanggal)) byDate.set(it.tanggal, it); });
      group.items = Array.from(byDate.values())
        .sort((a, b) => (a.tanggal < b.tanggal ? -1 : 1));
    });
    return groups;
  }

  // Deteksi USULAN langganan: keterangan+kategori sama, >=3x,
  // interval teratur (mingguan 1-4 / bulanan 1,2,3,6 / tahunan),
  // nominal mirip (toleransi cukup untuk satu kenaikan harga),
  // kemunculan terakhir masih segar, belum jadi jadwal rutin,
  // belum dikonfirmasi, belum ditolak pengguna.
  function detectSubscriptionPatterns(transactions, options) {
    const opts = options && typeof options === 'object' ? options : {};
    const today = subIsValidIsoDay(opts.today) ? String(opts.today).slice(0, 10)
      : new Date().toISOString().slice(0, 10);
    const limit = Math.max(1, Math.min(10, Math.trunc(Number(opts.limit) || 5)));
    const tracker = normalizeSubscriptionTracker(opts.tracker).tracker;
    const confirmedKeys = new Set(tracker.confirmed.map((c) => c.key));
    const dismissedKeys = new Set(tracker.dismissed);
    const existing = (Array.isArray(opts.recurring) ? opts.recurring : []).map((r) => ({
      kategoriKey: String((r && r.kategori) || '').trim().toLocaleLowerCase(),
      noteKey: normalizeSubscriptionNote(r && r.keterangan),
      nominal: Number(r && r.nominal) || 0,
      tipe: r && r.tipe
    }));
    const groups = groupSubscriptionTransactions(transactions, opts.wallets, true);
    const proposals = [];
    groups.forEach((group) => {
      if (confirmedKeys.has(group.key) || dismissedKeys.has(group.key)) return;
      const items = group.items.filter((it) => it.tanggal <= today);
      if (items.length < 3) return;
      const gaps = [];
      for (let i = 1; i < items.length; i += 1) {
        gaps.push(Math.round((subIsoMs(items[i].tanggal) - subIsoMs(items[i - 1].tanggal)) / 86400000));
      }
      const medianGap = subMedian(gaps);
      let frequency = null; let intervalCount = 1; let expectedGap = 0;
      const weekN = Math.round(medianGap / 7);
      if (weekN >= 1 && weekN <= 4 && Math.abs(medianGap - weekN * 7) <= 2) {
        frequency = 'weekly'; intervalCount = weekN; expectedGap = weekN * 7;
      } else {
        const monthOptions = [1, 2, 3, 6, 12];
        const monthN = monthOptions.reduce((best, n) =>
          Math.abs(medianGap - n * 30.4375) < Math.abs(medianGap - best * 30.4375) ? n : best, 1);
        if (Math.abs(medianGap - monthN * 30.4375) <= Math.max(5, monthN * 30.4375 * 0.16)) {
          if (monthN === 12) { frequency = 'yearly'; intervalCount = 1; }
          else { frequency = 'monthly'; intervalCount = monthN; }
          expectedGap = monthN * 30.4375;
        }
      }
      if (!frequency) return;
      const gapTol = Math.max(4, expectedGap * 0.22);
      if (!gaps.every((g) => Math.abs(g - expectedGap) <= gapTol)) return;
      const nominals = items.map((it) => it.nominal);
      const medianNominal = subMedian(nominals);
      // Toleransi cukup untuk satu kenaikan harga (~20%), tapi
      // pengeluaran bervariasi (belanja/bensin bulanan) bukan
      // langganan: nominal harus rapat di sekitar median.
      const within = nominals.filter((n) => Math.abs(n - medianNominal) <= medianNominal * 0.25).length;
      if (within < Math.ceil(items.length * 0.8)) return;
      if (Math.max(...nominals) / Math.min(...nominals) > 1.3) return;
      const last = items[items.length - 1];
      const ageDays = Math.round((subIsoMs(today) - subIsoMs(last.tanggal)) / 86400000);
      if (ageDays > expectedGap * 1.6 + 14) return;
      const alreadyRecurring = existing.some((r) => r.tipe === 'Pengeluaran' &&
        r.kategoriKey === group.kategori.trim().toLocaleLowerCase() &&
        ((group.noteKey && r.noteKey === group.noteKey) ||
          (group.currency === 'IDR' && r.nominal > 0 &&
            Math.abs(r.nominal - medianNominal) <= Math.max(medianNominal * 0.2, 5000))));
      if (alreadyRecurring) return;
      const displayNote = items.map((it) => it.keterangan).filter(Boolean).pop() || group.kategori;
      proposals.push({
        key: group.key,
        name: displayNote.replace(/\(rutin\)\s*$/i, '').trim() || group.kategori,
        keterangan: displayNote,
        kategori: group.kategori,
        nominal: subRoundMoney(last.nominal, group.currency),
        prevNominal: subPrevDistinctNominal(items),
        currency: group.currency,
        frequency, intervalCount,
        walletId: last.walletId || '',
        occurrences: items.length,
        firstDate: items[0].tanggal,
        lastDate: last.tanggal,
        nextDate: subNextEstimatedDate(last.tanggal, frequency, intervalCount, today),
        priceChange: subscriptionPriceChange(items)
      });
    });
    proposals.sort((a, b) => b.occurrences - a.occurrences ||
      (a.lastDate < b.lastDate ? 1 : -1));
    return proposals.slice(0, limit);
  }

  // Konfirmasi usulan = hanya menambah penanda di tracker.
  // Fungsi ini TIDAK membuat jadwal rutin/transaksi apa pun.
  function confirmSubscriptionProposal(tracker, proposal) {
    const base = normalizeSubscriptionTracker(tracker).tracker;
    if (!proposal || typeof proposal !== 'object') return base;
    const entry = {
      id: 'sub-' + Math.abs(Array.from(String(proposal.key || proposal.name || ''))
        .reduce((h, ch) => ((h * 31) + ch.charCodeAt(0)) | 0, 7)).toString(36),
      key: proposal.key,
      name: proposal.name,
      keterangan: proposal.keterangan || proposal.name,
      kategori: proposal.kategori,
      nominal: proposal.nominal,
      prevNominal: proposal.prevNominal,
      currency: proposal.currency,
      frequency: proposal.frequency,
      intervalCount: proposal.intervalCount,
      walletId: proposal.walletId,
      lastDate: proposal.lastDate,
      occurrences: proposal.occurrences
    };
    const next = {
      confirmed: base.confirmed.filter((c) => c.key !== entry.key).concat(entry),
      dismissed: base.dismissed.filter((k) => k !== entry.key)
    };
    return normalizeSubscriptionTracker(next).tracker;
  }
  function dismissSubscriptionProposal(tracker, key) {
    const base = normalizeSubscriptionTracker(tracker).tracker;
    const cleanKey = String(key || '').trim().slice(0, 240);
    if (!cleanKey) return base;
    return normalizeSubscriptionTracker({
      confirmed: base.confirmed.filter((c) => c.key !== cleanKey),
      dismissed: base.dismissed.concat(cleanKey)
    }).tracker;
  }
  function removeConfirmedSubscription(tracker, key) {
    const base = normalizeSubscriptionTracker(tracker).tracker;
    const cleanKey = String(key || '').trim();
    return {
      confirmed: base.confirmed.filter((c) => c.key !== cleanKey),
      dismissed: base.dismissed
    };
  }

  // Ringkasan panel: langganan terkonfirmasi dari jadwal rutin
  // bertanda + pola terkonfirmasi, total per mata uang (tidak
  // pernah dicampur), bukti naik/turun dari riwayat transaksi.
  // nextDateForRecurring disuntik UI (FinanceAnalysis) supaya
  // hitungan kemunculan jadwal tidak diduplikasi di sini.
  function buildSubscriptionSummary(input) {
    const opts = input && typeof input === 'object' ? input : {};
    const today = subIsValidIsoDay(opts.today) ? String(opts.today).slice(0, 10)
      : new Date().toISOString().slice(0, 10);
    const wallets = Array.isArray(opts.wallets) ? opts.wallets : [];
    const walletName = (id) => {
      const w = wallets.find((x) => x && String(x.id) === String(id));
      return w ? String(w.name || '') : '';
    };
    const tracker = normalizeSubscriptionTracker(opts.tracker).tracker;
    const history = groupSubscriptionTransactions(opts.transactions, wallets, false);
    const items = [];
    const unmarkedRecurring = [];
    const markedRecurringKeys = new Set();
    (Array.isArray(opts.recurring) ? opts.recurring : []).forEach((r) => {
      if (!r || r.tipe !== 'Pengeluaran') return;
      const active = String(r.active) !== 'false' && r.active !== false;
      if (!Boolean(r.isSubscription ?? r.is_subscription)) {
        unmarkedRecurring.push({
          id: r.id, kategori: r.kategori || '', keterangan: r.keterangan || '',
          nominal: Number(r.nominal) || 0, frequency: r.frequency || 'monthly',
          intervalCount: Math.max(1, Math.min(12, Math.trunc(Number(r.intervalCount) || 1))),
          active
        });
        return;
      }
      let frequency = SUBSCRIPTION_FREQUENCIES.includes(r.frequency) ? r.frequency : 'monthly';
      let intervalCount = Math.max(1, Math.min(12, Math.trunc(Number(r.intervalCount) || 1)));
      if (r.frequency === 'biweekly') { frequency = 'weekly'; intervalCount = 2; }
      const nominal = subRoundMoney(Number(r.nominal) || 0, 'IDR');
      const equiv = subscriptionMonthlyEquivalent(nominal, frequency, intervalCount, 'IDR');
      const histKey = subscriptionPatternKey(r.kategori, r.keterangan, 'IDR');
      markedRecurringKeys.add(histKey);
      const hist = history.get(histKey);
      items.push({
        source: 'recurring',
        id: r.id,
        key: histKey,
        name: String(r.keterangan || '').trim() || String(r.kategori || ''),
        keterangan: String(r.keterangan || ''),
        kategori: String(r.kategori || ''),
        nominal, currency: 'IDR', frequency, intervalCount,
        monthlyEquivalent: equiv.monthly, annualEquivalent: equiv.annual,
        nextDate: active && typeof opts.nextDateForRecurring === 'function'
          ? (opts.nextDateForRecurring(r, today) || '') : '',
        nextEstimated: false,
        walletId: '', walletName: '',
        active,
        priceChange: hist ? subscriptionPriceChange(hist.items) : null
      });
    });
    tracker.confirmed.forEach((c) => {
      // Pola yang sudah dijadikan jadwal rutin bertanda langganan
      // diwakili jadwalnya — jangan dihitung dua kali di total.
      if (markedRecurringKeys.has(c.key)) return;
      const hist = history.get(c.key);
      const histItems = hist ? hist.items.filter((it) => it.tanggal <= today) : [];
      const lastHist = histItems.length ? histItems[histItems.length - 1] : null;
      const nominal = lastHist ? subRoundMoney(lastHist.nominal, c.currency) : c.nominal;
      const lastDate = lastHist ? lastHist.tanggal : c.lastDate;
      const walletId = (lastHist && lastHist.walletId) || c.walletId || '';
      const equiv = subscriptionMonthlyEquivalent(nominal, c.frequency, c.intervalCount, c.currency);
      let priceChange = histItems.length ? subscriptionPriceChange(histItems) : null;
      if (!priceChange && c.prevNominal && c.prevNominal !== nominal) {
        const deltaPct = ((nominal - c.prevNominal) / c.prevNominal) * 100;
        if (Math.abs(deltaPct) >= 1) {
          priceChange = {
            direction: deltaPct > 0 ? 'up' : 'down',
            fromNominal: c.prevNominal, toNominal: nominal,
            fromDate: '', toDate: lastDate || '',
            deltaPct: Math.round(deltaPct * 10) / 10
          };
        }
      }
      items.push({
        source: 'pattern',
        id: c.id,
        key: c.key,
        name: c.name,
        keterangan: c.keterangan,
        kategori: c.kategori,
        nominal, currency: c.currency,
        frequency: c.frequency, intervalCount: c.intervalCount,
        monthlyEquivalent: equiv.monthly, annualEquivalent: equiv.annual,
        nextDate: lastDate ? subNextEstimatedDate(lastDate, c.frequency, c.intervalCount, today) : '',
        nextEstimated: true,
        walletId, walletName: walletName(walletId),
        active: true,
        occurrences: histItems.length || c.occurrences || 0,
        lastDate: lastDate || '',
        priceChange
      });
    });
    items.sort((a, b) => Number(b.active) - Number(a.active) ||
      String(a.currency).localeCompare(String(b.currency)) ||
      b.monthlyEquivalent - a.monthlyEquivalent);
    const totalsByCurrency = {};
    items.filter((it) => it.active).forEach((it) => {
      if (!totalsByCurrency[it.currency]) {
        totalsByCurrency[it.currency] = { currency: it.currency, monthly: 0, annual: 0, count: 0 };
      }
      const bucket = totalsByCurrency[it.currency];
      bucket.monthly = subRoundMoney(bucket.monthly + it.monthlyEquivalent, it.currency);
      bucket.annual = subRoundMoney(bucket.annual + it.annualEquivalent, it.currency);
      bucket.count += 1;
    });
    return {
      items,
      unmarkedRecurring,
      totalsByCurrency,
      activeCount: items.filter((it) => it.active).length,
      totalCount: items.length
    };
  }

  // ============================================================
  // Langkah 5 Catat Cepat (F4): ZAKAT PENGHASILAN + ZAKAT MAAL.
  // Rumus TERBUKA dan deterministik, ditampilkan langkah demi
  // langkah di panel: nisab = 85 gram emas, zakat = 2,5% dari
  // basis bila basis mencapai nisab. Harga emas diambil
  // OTOMATIS dari CoinGecko (PAX Gold, jalur existing
  // supabase-portfolio) saat panel dibuka, berlabel sumber +
  // waktu ambil; input manual pengguna (tersimpan per akun di
  // settings key 'zakatSettings', RLS own-rows, tanpa migrasi)
  // adalah override opsional yang MENANG bila diisi. Harga
  // perak tetap manual. Tanpa harga emas sama sekali (fetch
  // gagal + tanpa cache/manual), hasil TIDAK dihitung: fungsi
  // mengembalikan alasan 'gold_price_missing' — angka tidak
  // pernah dikarang. Ini kalkulator
  // bantu hitung, bukan fatwa; tidak ada pencatatan otomatis —
  // transaksi hanya lahir dari klik "Catat zakat ini" + Simpan
  // pengguna di form existing.
  // Pembulatan: nisab dan zakat dibulatkan ke rupiah terdekat
  // (Math.round); perbandingan nisab memakai angka bulat itu
  // supaya yang ditampilkan = yang dibandingkan.
  // ============================================================
  const ZAKAT_CATEGORY = 'Zakat/Sedekah';
  const ZAKAT_NISAB_GOLD_GRAMS = 85;
  const ZAKAT_RATE = 0.025;
  const ZAKAT_MAX_AMOUNT = 999999999999;

  function zakatDefaultSettings() {
    return {
      goldPricePerGram: null,
      silverPricePerGram: null,
      incomeMode: 'gross',
      basicNeeds: 0,
      haulDate: '',
      haulReminder: false,
      maal: {
        includeWallets: true,
        includeAssets: true,
        extraGoldGrams: 0,
        silverGrams: 0,
        receivables: 0,
        dueDebts: 0
      }
    };
  }
  function zakatCleanAmount(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) return 0;
    return Math.min(Math.round(n), ZAKAT_MAX_AMOUNT);
  }
  function zakatCleanGrams(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) return 0;
    return Math.min(Math.round(n * 1000) / 1000, 1000000);
  }
  function zakatCleanPrice(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return null;
    return Math.min(Math.round(n), ZAKAT_MAX_AMOUNT);
  }
  // 1 token PAX Gold (PAXG) = 1 troy ounce emas murni, dan harga
  // CoinGecko-nya Rupiah per token — satuan yang sama yang sudah
  // dipakai refresh harga aset emas di supabase-portfolio.js
  // (goldOz / 31.1034768 = harga per gram).
  const ZAKAT_GRAMS_PER_TROY_OUNCE = 31.1034768;
  function zakatGoldPricePerGramFromPaxg(paxgIdrPerOunce) {
    const n = Number(paxgIdrPerOunce);
    if (!Number.isFinite(n) || n <= 0) return null;
    return zakatCleanPrice(n / ZAKAT_GRAMS_PER_TROY_OUNCE);
  }
  // Harga efektif: manual (override pengguna) menang atas
  // otomatis; tanpa keduanya null (tidak dikarang).
  function resolveZakatGoldPrice(input) {
    const opts = input && typeof input === 'object' ? input : {};
    const manual = zakatCleanPrice(opts.manualPrice);
    if (manual !== null) return { price: manual, source: 'manual' };
    const auto = zakatCleanPrice(opts.autoPrice);
    if (auto !== null) return { price: auto, source: 'auto' };
    return { price: null, source: 'none' };
  }
  // Cache harga otomatis segar = diambil pada hari kalender
  // lokal yang sama; lewat hari = ambil lagi saat panel dibuka.
  function zakatGoldCacheFresh(fetchedAt, now) {
    const a = new Date(Number(fetchedAt) || 0);
    const b = new Date(Number(now) || 0);
    if (!Number.isFinite(a.getTime()) || !Number.isFinite(b.getTime()) || a.getTime() <= 0) return false;
    return a.getFullYear() === b.getFullYear()
      && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  }
  // Normalisasi pengaturan zakat (satu sumber kebenaran untuk
  // demo, settings server, backup). Ketat: nilai rusak DITOLAK
  // dengan alasan; longgar: dibersihkan ke bawaan aman.
  function normalizeZakatSettings(raw, options) {
    const strict = Boolean(options && options.strict);
    const errors = [];
    const out = zakatDefaultSettings();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { settings: out, errors: strict && raw !== undefined && raw !== null ? ['Pengaturan zakat tidak valid.'] : [] };
    }
    const priceField = (key, label) => {
      if (raw[key] === undefined || raw[key] === null || raw[key] === '' || raw[key] === 0) return;
      const clean = zakatCleanPrice(raw[key]);
      if (clean === null) errors.push(label + ' harus berupa angka lebih dari 0, atau kosongkan.');
      else out[key] = clean;
    };
    priceField('goldPricePerGram', 'Harga emas per gram');
    priceField('silverPricePerGram', 'Harga perak per gram');
    if (raw.incomeMode !== undefined) {
      if (raw.incomeMode === 'gross' || raw.incomeMode === 'net') out.incomeMode = raw.incomeMode;
      else errors.push('Pilihan bruto/neto tidak valid.');
    }
    if (raw.basicNeeds !== undefined) {
      const n = Number(raw.basicNeeds);
      if (!Number.isFinite(n) || n < 0) errors.push('Kebutuhan pokok tidak boleh negatif.');
      else out.basicNeeds = zakatCleanAmount(n);
    }
    if (raw.haulDate !== undefined && raw.haulDate !== null && raw.haulDate !== '') {
      const v = String(raw.haulDate).slice(0, 10);
      if (subIsValidIsoDay(v)) out.haulDate = v;
      else errors.push('Tanggal haul tidak valid.');
    }
    if (raw.haulReminder !== undefined) out.haulReminder = Boolean(raw.haulReminder);
    const maal = raw.maal && typeof raw.maal === 'object' && !Array.isArray(raw.maal) ? raw.maal : null;
    if (raw.maal !== undefined && !maal) errors.push('Data harta zakat maal tidak valid.');
    if (maal) {
      if (maal.includeWallets !== undefined) out.maal.includeWallets = Boolean(maal.includeWallets);
      if (maal.includeAssets !== undefined) out.maal.includeAssets = Boolean(maal.includeAssets);
      [['extraGoldGrams', 'Emas tambahan (gram)'], ['silverGrams', 'Perak (gram)']].forEach(([key, label]) => {
        if (maal[key] === undefined) return;
        const n = Number(maal[key]);
        if (!Number.isFinite(n) || n < 0) errors.push(label + ' tidak boleh negatif.');
        else out.maal[key] = zakatCleanGrams(n);
      });
      [['receivables', 'Piutang lancar'], ['dueDebts', 'Utang jatuh tempo']].forEach(([key, label]) => {
        if (maal[key] === undefined) return;
        const n = Number(maal[key]);
        if (!Number.isFinite(n) || n < 0) errors.push(label + ' tidak boleh negatif.');
        else out.maal[key] = zakatCleanAmount(n);
      });
    }
    return { settings: out, errors };
  }
  function isZakatCategory(kategori) {
    return /zakat/i.test(String(kategori || ''));
  }
  // Kategori tujuan pencatatan: pakai kategori zakat yang sudah
  // dimiliki pengguna bila ada, selain itu 'Zakat/Sedekah'.
  function resolveZakatCategory(categoriesPengeluaran) {
    const list = Array.isArray(categoriesPengeluaran) ? categoriesPengeluaran : [];
    const existing = list.find((c) => isZakatCategory(c));
    return existing ? String(existing) : ZAKAT_CATEGORY;
  }
  function zakatTxCurrency(tx, wallets) {
    if (tx && tx.currency) return String(tx.currency).toUpperCase();
    const w = (Array.isArray(wallets) ? wallets : [])
      .find((x) => x && String(x.id) === String(tx && tx.walletId));
    return String((w && w.currency) || 'IDR').toUpperCase();
  }
  // Basis penghasilan siklus berjalan dari data: pemasukan
  // Rupiah dalam rentang siklus, TANPA utang/piutang (bukan
  // penghasilan) dan tanpa penyesuaian saldo. Rentang siklus
  // dihitung pemanggil (FinanceAnalysis.getPeriodRange).
  function zakatIncomeFromTransactions(transactions, wallets, range) {
    const start = range && range.start ? String(range.start).slice(0, 10) : '';
    const end = range && range.end ? String(range.end).slice(0, 10) : '';
    let total = 0;
    let count = 0;
    (Array.isArray(transactions) ? transactions : []).forEach((tx) => {
      if (!tx || tx.tipe !== 'Pemasukan') return;
      const date = String(tx.tanggal || '').slice(0, 10);
      if (start && date < start) return;
      if (end && date > end) return;
      if (/^(utang|piutang|transfer|reimburse)/i.test(String(tx.kategori || ''))) return;
      if (/penyesuaian saldo/i.test(String(tx.kategori || ''))) return;
      if (zakatTxCurrency(tx, wallets) !== 'IDR') return;
      const nominal = Number(tx.nominal) || 0;
      if (nominal <= 0) return;
      total += nominal;
      count += 1;
    });
    return { total: Math.round(total), count };
  }
  // Zakat penghasilan: nisab bulanan = 85 gram emas / 12.
  // Bruto: basis = penghasilan. Neto: basis = penghasilan
  // dikurangi kebutuhan pokok isian pengguna (tidak di bawah 0).
  function computeZakatIncome(input) {
    const opts = input && typeof input === 'object' ? input : {};
    const income = zakatCleanAmount(opts.income);
    const mode = opts.mode === 'net' ? 'net' : 'gross';
    const basicNeeds = mode === 'net' ? zakatCleanAmount(opts.basicNeeds) : 0;
    const base = Math.max(0, income - basicNeeds);
    const goldPricePerGram = zakatCleanPrice(opts.goldPricePerGram);
    if (goldPricePerGram === null) {
      return {
        ok: false, reason: 'gold_price_missing', income, mode, basicNeeds, base,
        goldPricePerGram: null, nisabAnnual: null, nisabMonthly: null,
        reachesNisab: false, shortfall: null, zakat: null
      };
    }
    const nisabAnnual = Math.round(ZAKAT_NISAB_GOLD_GRAMS * goldPricePerGram);
    const nisabMonthly = Math.round(nisabAnnual / 12);
    const reachesNisab = base >= nisabMonthly;
    return {
      ok: true, reason: reachesNisab ? 'reaches_nisab' : 'below_nisab',
      income, mode, basicNeeds, base, goldPricePerGram,
      nisabAnnual, nisabMonthly, reachesNisab,
      shortfall: reachesNisab ? 0 : nisabMonthly - base,
      zakat: reachesNisab ? Math.round(base * ZAKAT_RATE) : 0
    };
  }
  // Zakat maal: harta bersih = saldo dompet + aset tercatat
  // (selain emas) + emas (gram x harga manual) + perak (gram x
  // harga manual) + piutang lancar - utang jatuh tempo.
  // Nisab = 85 gram emas (harga manual yang sama).
  function computeZakatMaal(input) {
    const opts = input && typeof input === 'object' ? input : {};
    const walletBalance = Math.round(Number(opts.walletBalance) || 0);
    const assetsValue = zakatCleanAmount(opts.assetsValue);
    const goldGrams = zakatCleanGrams(opts.goldGrams);
    const silverGrams = zakatCleanGrams(opts.silverGrams);
    const receivables = zakatCleanAmount(opts.receivables);
    const dueDebts = zakatCleanAmount(opts.dueDebts);
    const goldPricePerGram = zakatCleanPrice(opts.goldPricePerGram);
    const silverPricePerGram = zakatCleanPrice(opts.silverPricePerGram);
    const base = {
      walletBalance, assetsValue, goldGrams, silverGrams,
      receivables, dueDebts, goldPricePerGram, silverPricePerGram
    };
    if (goldPricePerGram === null) {
      return Object.assign(base, {
        ok: false, reason: 'gold_price_missing', goldValue: null,
        silverValue: silverGrams > 0 && silverPricePerGram !== null
          ? Math.round(silverGrams * silverPricePerGram) : (silverGrams > 0 ? null : 0),
        grossWealth: null, netWealth: null, nisab: null,
        reachesNisab: false, shortfall: null, zakat: null
      });
    }
    if (silverGrams > 0 && silverPricePerGram === null) {
      return Object.assign(base, {
        ok: false, reason: 'silver_price_missing',
        goldValue: Math.round(goldGrams * goldPricePerGram), silverValue: null,
        grossWealth: null, netWealth: null,
        nisab: Math.round(ZAKAT_NISAB_GOLD_GRAMS * goldPricePerGram),
        reachesNisab: false, shortfall: null, zakat: null
      });
    }
    const goldValue = Math.round(goldGrams * goldPricePerGram);
    const silverValue = Math.round(silverGrams * (silverPricePerGram || 0));
    const grossWealth = walletBalance + assetsValue + goldValue + silverValue + receivables;
    const netWealth = grossWealth - dueDebts;
    const nisab = Math.round(ZAKAT_NISAB_GOLD_GRAMS * goldPricePerGram);
    const reachesNisab = netWealth >= nisab;
    return Object.assign(base, {
      ok: true, reason: reachesNisab ? 'reaches_nisab' : 'below_nisab',
      goldValue, silverValue, grossWealth, netWealth, nisab, reachesNisab,
      shortfall: reachesNisab ? 0 : nisab - netWealth,
      zakat: reachesNisab ? Math.round(netWealth * ZAKAT_RATE) : 0
    });
  }
  // Komponen maal dari data yang BENAR-BENAR ada: saldo dompet
  // Rupiah bersih (kartu kredit/paylater tidak ikut — utangnya
  // diisi manual di utang jatuh tempo bila mau dikurangkan;
  // dompet valas tidak ikut karena belum dikonversi), aset
  // tercatat selain emas pada nilai tercatatnya, dan gram emas
  // dari aset emas (dinilai harga efektif (manual/otomatis), BUKAN nilai
  // pasar yang mungkin pernah diambil aplikasi). Sisanya
  // input manual dari pengaturan.
  function zakatMaalFromData(input) {
    const opts = input && typeof input === 'object' ? input : {};
    const settings = normalizeZakatSettings(opts.settings).settings;
    const wallets = Array.isArray(opts.wallets) ? opts.wallets : [];
    const balances = opts.walletBalances && typeof opts.walletBalances === 'object'
      ? opts.walletBalances : {};
    let walletBalanceAll = 0;
    let foreignWalletCount = 0;
    let creditWalletCount = 0;
    wallets.forEach((w) => {
      if (!w) return;
      const kind = String(w.kind || '').toLowerCase();
      if (kind === 'credit_card' || kind === 'paylater') { creditWalletCount += 1; return; }
      if (String(w.currency || 'IDR').toUpperCase() !== 'IDR') { foreignWalletCount += 1; return; }
      walletBalanceAll += Number(balances[w.id]) || 0;
    });
    let assetsValueAll = 0;
    let assetGoldGrams = 0;
    let assetCount = 0;
    (Array.isArray(opts.assets) ? opts.assets : []).forEach((a) => {
      if (!a) return;
      if (String(a.type || '').toLowerCase() === 'emas') {
        assetGoldGrams += zakatCleanGrams(a.quantity);
      } else {
        assetsValueAll += zakatCleanAmount(a.value);
        assetCount += 1;
      }
    });
    const result = computeZakatMaal({
      walletBalance: settings.maal.includeWallets ? Math.round(walletBalanceAll) : 0,
      assetsValue: settings.maal.includeAssets ? assetsValueAll : 0,
      goldGrams: assetGoldGrams + settings.maal.extraGoldGrams,
      goldPricePerGram: settings.goldPricePerGram,
      silverGrams: settings.maal.silverGrams,
      silverPricePerGram: settings.silverPricePerGram,
      receivables: settings.maal.receivables,
      dueDebts: settings.maal.dueDebts
    });
    return Object.assign(result, {
      settings,
      walletBalanceAll: Math.round(walletBalanceAll),
      assetsValueAll, assetGoldGrams, assetCount,
      foreignWalletCount, creditWalletCount
    });
  }
  // Riwayat zakat tercatat tahun berjalan dari transaksi
  // kategori zakat (Rupiah saja; valas tidak dicampur).
  function zakatHistorySummary(transactions, wallets, year) {
    const y = String(Math.trunc(Number(year) || 0));
    const items = (Array.isArray(transactions) ? transactions : [])
      .filter((tx) => tx && tx.tipe === 'Pengeluaran' && isZakatCategory(tx.kategori)
        && String(tx.tanggal || '').slice(0, 4) === y
        && zakatTxCurrency(tx, wallets) === 'IDR'
        && (Number(tx.nominal) || 0) > 0)
      .map((tx) => ({
        id: tx.id, tanggal: String(tx.tanggal).slice(0, 10),
        kategori: String(tx.kategori || ''), keterangan: String(tx.keterangan || ''),
        nominal: Math.round(Number(tx.nominal) || 0)
      }))
      .sort((a, b) => b.tanggal.localeCompare(a.tanggal));
    return {
      year: Number(y), items, count: items.length,
      total: items.reduce((sum, it) => sum + it.nominal, 0)
    };
  }
  // Haul sederhana: tanggal diisi pengguna; pengingat hanya
  // tampil bila opt-in DAN haul dalam 30 hari / sudah lewat.
  function zakatHaulStatus(haulDate, today, reminderOptIn) {
    const haul = subIsValidIsoDay(haulDate) ? String(haulDate).slice(0, 10) : '';
    const now = subIsValidIsoDay(today) ? String(today).slice(0, 10) : '';
    if (!haul || !now) {
      return { haulDate: haul, daysLeft: null, due: false, showReminder: false };
    }
    const daysLeft = Math.round((subIsoMs(haul) - subIsoMs(now)) / 86400000);
    return {
      haulDate: haul, daysLeft, due: daysLeft <= 0,
      showReminder: Boolean(reminderOptIn) && daysLeft <= 30
    };
  }

  // ============================================================
  // Langkah 6 Catat Cepat (F2): PENGINGAT OPT-IN BOT TELEGRAM.
  // Pengaturan per akun di settings (key 'reminderSettings',
  // RLS own-rows, tanpa migrasi — pola langkah 2-5). Bawaan
  // MATI semua; opt-in eksplisit per jenis; jam kirim hanya
  // dari daftar jam wajar WIB. Bentuk ini cermin persis
  // normalizeReminderSettings di edge function
  // (supabase/functions/telegram-bot/reminders.ts) yang
  // menentukan siapa menerima apa kapan — tes langkah 6
  // mengunci keduanya tidak berpisah.
  // Haul zakat: flag haulTelegram hanya memilih kanal Telegram;
  // opt-in + tanggal haul tetap satu sumber di zakatSettings
  // langkah 5 (tidak ada opt-in haul kedua yang membingungkan).
  // ============================================================
  const REMINDER_HOURS_WIB = [7, 12, 17, 19, 21];
  const REMINDER_DEFAULT_HOUR_WIB = 19;

  function reminderDefaultSettings() {
    return {
      weeklySummary: false,
      billReminder: false,
      gentleNudge: false,
      haulTelegram: false,
      hourWib: REMINDER_DEFAULT_HOUR_WIB,
      lang: 'id'
    };
  }
  function normalizeReminderSettings(raw, options) {
    const strict = Boolean(options && options.strict);
    const errors = [];
    const out = reminderDefaultSettings();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return {
        settings: out,
        errors: strict && raw !== undefined && raw !== null
          ? ['Pengaturan pengingat tidak valid.'] : []
      };
    }
    ['weeklySummary', 'billReminder', 'gentleNudge', 'haulTelegram'].forEach((key) => {
      if (raw[key] === undefined) return;
      if (typeof raw[key] === 'boolean') out[key] = raw[key];
      else if (strict) errors.push('Pilihan pengingat tidak valid.');
      else out[key] = Boolean(raw[key]);
    });
    if (raw.hourWib !== undefined) {
      const h = Number(raw.hourWib);
      if (REMINDER_HOURS_WIB.includes(h)) out.hourWib = h;
      else if (strict) errors.push('Jam kirim pengingat tidak valid.');
    }
    if (raw.lang !== undefined) {
      if (raw.lang === 'id' || raw.lang === 'en') out.lang = raw.lang;
      else if (strict) errors.push('Bahasa pengingat tidak valid.');
    }
    return { settings: out, errors };
  }
  function anyReminderOn(settings) {
    const s = normalizeReminderSettings(settings).settings;
    return s.weeklySummary || s.billReminder || s.gentleNudge || s.haulTelegram;
  }

  // ============================================================
  // v3.29: TARGET EMAS DALAM GRAM. Kolom target_amount goal tetap
  // rupiah (tanpa kolom DB baru): saat simpan diisi gram × harga
  // per gram saat itu. Gram per goal disimpan di settings per
  // pengguna (key 'goalGoldGrams', RLS own-rows, tanpa migrasi —
  // pola categoryIcons). Bentuk:
  //   { [goalId]: { grams, manualPricePerGram?, priceUpdatedAt? } }
  // Harga per gram: aset bertipe emas milik pengguna (value ÷
  // quantity gram; nilainya diperbarui job harga server). Tanpa
  // aset emas dipakai harga manual pengguna; tanpa keduanya harga
  // null — angka tidak dikarang. Render tidak pernah menyimpan:
  // selisih harga hanya memunculkan tombol "Perbarui target rupiah".
  // ============================================================
  const GOAL_GOLD_MAX_GRAMS = 100000;
  const GOAL_GOLD_MAX_ENTRIES = 100;
  const GOAL_GOLD_MAX_BYTES = 16384;
  const GOAL_GOLD_MAX_PRICE = 100000000;
  const GOAL_GOLD_MAX_AMOUNT = 999999999999;
  // Tombol perbarui muncul bila estimasi bergeser >= Rp 1.000 DAN
  // >= 0,5% dari target tersimpan (riak harga harian tidak memicu).
  const GOAL_GOLD_UPDATE_MIN_RP = 1000;
  const GOAL_GOLD_UPDATE_MIN_RATIO = 0.005;
  const GOAL_GOLD_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
  const GOAL_GOLD_FIELDS = ['grams', 'manualPricePerGram', 'priceUpdatedAt'];

  function cleanGoalGoldGrams(value) {
    if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0 || n > GOAL_GOLD_MAX_GRAMS) return null;
    const rounded = Math.round(n * 1000) / 1000;
    return rounded > 0 ? rounded : null;
  }
  function cleanGoalGoldPrice(value) {
    if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0 || n > GOAL_GOLD_MAX_PRICE) return null;
    const rounded = Math.round(n);
    return rounded >= 1 ? rounded : null;
  }
  // Baca longgar: entri rusak dibuang. Strict (jalur simpan): angka
  // wajib bertipe number, kolom asing dan entri rusak DITOLAK dengan
  // alasan, ukuran dibatasi jumlah entri + byte JSON.
  function normalizeGoalGoldGrams(raw, options) {
    const strict = Boolean(options && options.strict);
    const errors = [];
    const map = {};
    if (raw === undefined || raw === null) return { map, errors };
    if (typeof raw !== 'object' || Array.isArray(raw)) {
      return { map, errors: strict ? ['Data target emas tidak valid.'] : [] };
    }
    const ids = Object.keys(raw);
    if (ids.length > GOAL_GOLD_MAX_ENTRIES) {
      errors.push('Terlalu banyak target emas (maks ' + GOAL_GOLD_MAX_ENTRIES + ').');
    }
    ids.slice(0, GOAL_GOLD_MAX_ENTRIES).forEach((id) => {
      if (!GOAL_GOLD_ID_RE.test(id)) { errors.push('ID target emas tidak valid.'); return; }
      const entry = raw[id];
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        errors.push('Data gram untuk target tidak valid.');
        return;
      }
      const unknown = Object.keys(entry).filter((k) => GOAL_GOLD_FIELDS.indexOf(k) === -1);
      if (unknown.length) errors.push('Kolom target emas tidak dikenal: ' + unknown.slice(0, 3).join(', ') + '.');
      if (strict && typeof entry.grams !== 'number') {
        errors.push('Berat emas harus berupa angka.');
        return;
      }
      const grams = cleanGoalGoldGrams(entry.grams);
      if (grams === null) {
        errors.push('Berat emas harus lebih dari 0 dan paling banyak 100.000 gram.');
        return;
      }
      const out = { grams };
      const rawPrice = entry.manualPricePerGram;
      if (rawPrice !== undefined && rawPrice !== null && rawPrice !== '') {
        const price = (strict && typeof rawPrice !== 'number') ? null : cleanGoalGoldPrice(rawPrice);
        if (price === null) errors.push('Harga emas manual per gram tidak valid.');
        else out.manualPricePerGram = price;
      }
      const rawDate = entry.priceUpdatedAt;
      if (rawDate !== undefined && rawDate !== null && rawDate !== '') {
        const d = String(rawDate);
        if (/^\d{4}-\d{2}-\d{2}$/.test(d) && subIsValidIsoDay(d)) out.priceUpdatedAt = d;
        else errors.push('Tanggal harga emas tidak valid.');
      }
      map[id] = out;
    });
    if (JSON.stringify(map).length > GOAL_GOLD_MAX_BYTES) {
      errors.push('Data target emas terlalu besar.');
    }
    return { map, errors: strict ? errors : [] };
  }
  // Simpan lewat PATCH per goal, bukan snapshot peta utuh: perangkat
  // basi / antrean offline tidak boleh mengembalikan gram goal LAIN ke
  // nilai lama. Bentuk: { goalId, entry } (entry null = hapus entri
  // goal itu) atau { patches: [ ... ] } untuk gabung banyak entri
  // (restore). Entry divalidasi strict sama dengan simpan biasa.
  function normalizeGoalGoldPatch(raw) {
    const fail = (msg) => ({ patches: [], errors: [msg] });
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fail('Perubahan target emas tidak valid.');
    const many = Object.prototype.hasOwnProperty.call(raw, 'patches');
    if (many && Object.keys(raw).length !== 1) return fail('Perubahan target emas tidak valid.');
    const list = many ? raw.patches : [raw];
    if (!Array.isArray(list) || !list.length || list.length > GOAL_GOLD_MAX_ENTRIES) return fail('Perubahan target emas tidak valid.');
    const errors = [];
    const patches = [];
    list.forEach((p) => {
      if (!p || typeof p !== 'object' || Array.isArray(p) || !Object.prototype.hasOwnProperty.call(p, 'entry')
        || Object.keys(p).some((k) => k !== 'goalId' && k !== 'entry')) {
        errors.push('Perubahan target emas tidak valid.');
        return;
      }
      const id = typeof p.goalId === 'string' ? p.goalId : '';
      if (!GOAL_GOLD_ID_RE.test(id)) { errors.push('ID target emas tidak valid.'); return; }
      if (p.entry === null) { patches.push({ goalId: id, entry: null }); return; }
      const res = normalizeGoalGoldGrams({ [id]: p.entry }, { strict: true });
      if (res.errors.length || !res.map[id]) { errors.push(...(res.errors.length ? res.errors : ['Data gram untuk target tidak valid.'])); return; }
      patches.push({ goalId: id, entry: res.map[id] });
    });
    return { patches: errors.length ? [] : patches, errors };
  }
  // Terapkan patch di atas peta (dibaca longgar) — goal lain tidak
  // tersentuh; entry null menghapus satu entri.
  function applyGoalGoldPatches(map, patches) {
    const next = Object.assign({}, normalizeGoalGoldGrams(map).map);
    (Array.isArray(patches) ? patches : []).forEach((p) => {
      if (!p || !p.goalId) return;
      if (p.entry === null) delete next[p.goalId];
      else next[p.goalId] = p.entry;
    });
    return next;
  }
  // Pangkas entri goal yang sudah tidak ada. Daftar id harus segar
  // (dari server); null = tidak diketahui, peta tidak diubah.
  function pruneGoalGoldMap(map, goalIds) {
    if (!Array.isArray(goalIds)) return Object.assign({}, map);
    const keep = new Set(goalIds.map(String));
    const next = {};
    Object.keys(map || {}).forEach((id) => { if (keep.has(id)) next[id] = map[id]; });
    return next;
  }
  // Harga per gram dari aset emas pengguna: rata-rata tertimbang
  // seluruh aset emas (Σ value ÷ Σ gram). Tanggal = riwayat nilai
  // aset emas terbaru (asset_value_history, termasuk price_refresh
  // job server); kosong bila riwayatnya tidak termuat.
  function goalGoldAssetPrice(assets, assetHistory) {
    let grams = 0;
    let value = 0;
    const ids = [];
    const names = [];
    (Array.isArray(assets) ? assets : []).forEach((a) => {
      if (!a || String(a.type || '').toLowerCase() !== 'emas') return;
      const q = Number(a.quantity);
      const v = Number(a.value);
      if (!Number.isFinite(q) || q <= 0 || !Number.isFinite(v) || v <= 0) return;
      grams += q;
      value += v;
      ids.push(String(a.id));
      names.push(String(a.name || '').trim());
    });
    if (!(grams > 0)) return null;
    const price = cleanGoalGoldPrice(value / grams);
    if (price === null) return null;
    let updatedAt = '';
    (Array.isArray(assetHistory) ? assetHistory : []).forEach((h) => {
      if (!h || ids.indexOf(String(h.asset_id)) === -1) return;
      const at = String(h.created_at || '');
      if (at > updatedAt) updatedAt = at;
    });
    return { price, source: 'asset', assetCount: ids.length, assetName: ids.length === 1 ? names[0] : '', updatedAt };
  }
  function resolveGoalGoldPrice(entry, assets, assetHistory) {
    const fromAsset = goalGoldAssetPrice(assets, assetHistory);
    if (fromAsset) return fromAsset;
    const manual = entry ? cleanGoalGoldPrice(entry.manualPricePerGram) : null;
    if (manual !== null) {
      return { price: manual, source: 'manual', assetCount: 0, assetName: '', updatedAt: (entry && entry.priceUpdatedAt) || '' };
    }
    return { price: null, source: 'none', assetCount: 0, assetName: '', updatedAt: '' };
  }
  function goalGoldTargetAmount(grams, pricePerGram) {
    const g = cleanGoalGoldGrams(grams);
    const p = cleanGoalGoldPrice(pricePerGram);
    if (g === null || p === null) return null;
    return Math.min(Math.round(g * p), GOAL_GOLD_MAX_AMOUNT);
  }
  // Progres gram = tabungan terkumpul ÷ harga per gram kini;
  // estimasi = gram target × harga kini. needsUpdate hanya penanda
  // tampilan (tombol), bukan perintah simpan.
  function goalGoldProgress(goal, entry, priceInfo) {
    const grams = entry ? cleanGoalGoldGrams(entry.grams) : null;
    if (grams === null) return null;
    const current = Math.max(0, Number(goal && goal.currentAmount) || 0);
    const savedTarget = Math.max(0, Number(goal && goal.targetAmount) || 0);
    const price = priceInfo ? cleanGoalGoldPrice(priceInfo.price) : null;
    if (price === null) {
      return { grams, price: null, gramsSaved: null, percent: null, estimate: null, savedTarget, diff: null, needsUpdate: false };
    }
    const gramsSaved = current / price;
    const estimate = goalGoldTargetAmount(grams, price);
    const diff = estimate - savedTarget;
    const needsUpdate = Math.abs(diff) >= GOAL_GOLD_UPDATE_MIN_RP
      && Math.abs(diff) >= savedTarget * GOAL_GOLD_UPDATE_MIN_RATIO;
    const percent = Math.max(0, Math.min(100, (gramsSaved / grams) * 100));
    return { grams, price, gramsSaved, percent, estimate, savedTarget, diff, needsUpdate };
  }

  // ============================================================
  // v3.40: dua setting baru, pola goalGoldGrams (settings per
  // pengguna, RLS own-rows, tanpa migrasi, simpan lewat PATCH per
  // entri, baca longgar / simpan strict):
  //   creditWalletMeta: { [walletId]: { minPayPct?, minPayAmount?,
  //     interestPctMonthly? } } — parameter minimal bayar dan bunga
  //     dompet kartu kredit/PayLater. Tagihan tetap dari transaksi.
  //   arisanGroups: { [groupId]: grup arisan } — pelacak saja; tidak
  //     ada transaksi yang dibuat dari data ini tanpa konfirmasi.
  // ============================================================
  const SETTING_ENTRY_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
  // C1 (audit v3.30–3.42): nama ini lolos regex tetapi `map[id] = …`
  // pada objek biasa mengganti prototype, jadi entri hilang diam-diam.
  const RESERVED_SETTING_IDS = ['__proto__', 'constructor', 'prototype'];
  function validSettingId(id) {
    return typeof id === 'string' && SETTING_ENTRY_ID_RE.test(id) && RESERVED_SETTING_IDS.indexOf(id) === -1;
  }
  const CREDIT_META_MAX_ENTRIES = 50;
  const CREDIT_META_MAX_BYTES = 8192;
  const CREDIT_META_MAX_AMOUNT = 999999999999;
  const CREDIT_META_MAX_INTEREST_PCT = 20;
  const CREDIT_META_FIELDS = ['minPayPct', 'minPayAmount', 'interestPctMonthly'];
  const ARISAN_MAX_GROUPS = 20;
  const ARISAN_MIN_MEMBERS = 2;
  const ARISAN_MAX_MEMBERS = 50;
  const ARISAN_MAX_NAME = 60;
  const ARISAN_MAX_BYTES = 32768;
  const ARISAN_MAX_CONTRIBUTION = 10000000000;
  const ARISAN_MEMBER_ID_RE = /^[A-Za-z0-9_-]{1,16}$/;
  const ARISAN_GROUP_FIELDS = ['name', 'contribution', 'schedule', 'dayOfMonth', 'startMonth', 'dates', 'members', 'meId', 'rounds'];

  function settingJsonBytes(value) {
    const s = JSON.stringify(value);
    return typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(s).length : s.length * 3;
  }
  function hasOwn(obj, key) { return Object.prototype.hasOwnProperty.call(obj, key); }

  // Angka dari setting: strict menolak string ("5") supaya bentuk yang
  // tersimpan selalu number; baca longgar menerima string angka lama.
  function settingNumber(value, strict) {
    if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
    if (strict && typeof value !== 'number') return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }

  function cleanCreditMetaEntry(entry, strict, errors) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      errors.push('Pengaturan dompet kredit tidak valid.');
      return null;
    }
    const unknown = Object.keys(entry).filter((k) => CREDIT_META_FIELDS.indexOf(k) === -1);
    if (unknown.length) errors.push('Kolom pengaturan dompet kredit tidak dikenal: ' + unknown.slice(0, 3).join(', ') + '.');
    const out = {};
    if (entry.minPayPct !== undefined && entry.minPayPct !== null) {
      const n = settingNumber(entry.minPayPct, strict);
      if (n === null || n <= 0 || n > 100) errors.push('Persen minimal bayar harus lebih dari 0 dan paling besar 100.');
      else out.minPayPct = Math.round(n * 100) / 100;
    }
    if (entry.minPayAmount !== undefined && entry.minPayAmount !== null) {
      const n = settingNumber(entry.minPayAmount, strict);
      if (n === null || n <= 0 || n > CREDIT_META_MAX_AMOUNT) errors.push('Nominal minimal bayar harus lebih dari 0.');
      // C2: mata uang dompet tidak diketahui di sini; simpan sampai sen
      // (2 = desimal terbanyak mata uang yang didukung). Pembulatan per
      // mata uang dompet terjadi saat input (ui-kredit roundToCurrency)
      // dan saat hitung (minimumPayment).
      else out.minPayAmount = Math.round(n * 100) / 100;
    }
    if (entry.interestPctMonthly !== undefined && entry.interestPctMonthly !== null) {
      const n = settingNumber(entry.interestPctMonthly, strict);
      if (n === null || n < 0 || n > CREDIT_META_MAX_INTEREST_PCT) {
        errors.push('Bunga/biaya per bulan harus antara 0 dan ' + CREDIT_META_MAX_INTEREST_PCT + '%.');
      } else out.interestPctMonthly = Math.round(n * 100) / 100;
    }
    if (!Object.keys(out).length) {
      if (!unknown.length) errors.push('Isi minimal satu pengaturan dompet kredit.');
      return null;
    }
    return out;
  }

  function normalizeCreditWalletMeta(raw, options) {
    const strict = Boolean(options && options.strict);
    const map = {};
    if (raw === undefined || raw === null) return { map, errors: [] };
    if (typeof raw !== 'object' || Array.isArray(raw)) {
      return { map, errors: strict ? ['Pengaturan dompet kredit tidak valid.'] : [] };
    }
    const errors = [];
    const ids = Object.keys(raw);
    if (ids.length > CREDIT_META_MAX_ENTRIES) errors.push('Terlalu banyak pengaturan dompet kredit (maks ' + CREDIT_META_MAX_ENTRIES + ').');
    ids.slice(0, CREDIT_META_MAX_ENTRIES).forEach((id) => {
      if (!validSettingId(id)) { errors.push('ID dompet kredit tidak valid.'); return; }
      const entryErrors = [];
      const clean = cleanCreditMetaEntry(raw[id], strict, entryErrors);
      errors.push(...entryErrors);
      if (clean && (!strict || !entryErrors.length)) map[id] = clean;
    });
    if (settingJsonBytes(map) > CREDIT_META_MAX_BYTES) errors.push('Pengaturan dompet kredit terlalu besar.');
    return { map, errors: strict ? errors : [] };
  }

  function cleanArisanName(value) {
    if (typeof value !== 'string') return null;
    if (/[\u0000-\u001f\u007f]/.test(value)) return null;
    const s = value.replace(/\s+/g, ' ').trim();
    return s.length >= 1 && s.length <= ARISAN_MAX_NAME ? s : null;
  }

  // Satu grup arisan. Urutan array members = urutan giliran: putaran
  // ke-i jatuh ke members[i-1] kecuali rounds[i].recipientId diisi
  // (arisan kocok). Jumlah putaran = jumlah anggota.
  function cleanArisanGroup(raw, strict, errors) {
    const bad = (msg) => { errors.push(msg); return null; };
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return bad('Data grup arisan tidak valid.');
    const unknown = Object.keys(raw).filter((k) => ARISAN_GROUP_FIELDS.indexOf(k) === -1);
    if (unknown.length) return bad('Kolom grup arisan tidak dikenal: ' + unknown.slice(0, 3).join(', ') + '.');
    const name = cleanArisanName(raw.name);
    if (!name) return bad('Nama grup arisan wajib 1–' + ARISAN_MAX_NAME + ' karakter.');
    const contribution = settingNumber(raw.contribution, strict);
    if (contribution === null || contribution < 1 || contribution > ARISAN_MAX_CONTRIBUTION) {
      return bad('Iuran per putaran harus lebih dari 0.');
    }
    if (!Array.isArray(raw.members) || raw.members.length < ARISAN_MIN_MEMBERS || raw.members.length > ARISAN_MAX_MEMBERS) {
      return bad('Anggota arisan harus ' + ARISAN_MIN_MEMBERS + '–' + ARISAN_MAX_MEMBERS + ' orang.');
    }
    const members = [];
    const memberIds = new Set();
    for (const m of raw.members) {
      if (!m || typeof m !== 'object' || Array.isArray(m) || Object.keys(m).some((k) => k !== 'id' && k !== 'name')) {
        return bad('Data anggota arisan tidak valid.');
      }
      const id = typeof m.id === 'string' ? m.id : '';
      if (!ARISAN_MEMBER_ID_RE.test(id) || memberIds.has(id)) return bad('ID anggota arisan tidak valid atau ganda.');
      const memberName = cleanArisanName(m.name);
      if (!memberName) return bad('Nama anggota arisan wajib 1–' + ARISAN_MAX_NAME + ' karakter.');
      memberIds.add(id);
      members.push({ id, name: memberName });
    }
    const out = { name, contribution: Math.round(contribution), schedule: '', members };
    if (raw.schedule === 'monthly') {
      const day = settingNumber(raw.dayOfMonth, strict);
      if (day === null || !Number.isInteger(day) || day < 1 || day > 31) return bad('Tanggal arisan bulanan harus 1–31.');
      const start = String(raw.startMonth || '');
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(start)) return bad('Bulan mulai arisan tidak valid.');
      out.schedule = 'monthly';
      out.dayOfMonth = day;
      out.startMonth = start;
    } else if (raw.schedule === 'dates') {
      const dates = Array.isArray(raw.dates) ? raw.dates.map((d) => String(d || '')) : null;
      if (!dates || dates.length !== members.length) return bad('Jumlah tanggal arisan harus sama dengan jumlah anggota.');
      for (let i = 0; i < dates.length; i += 1) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dates[i]) || !subIsValidIsoDay(dates[i])) return bad('Tanggal putaran arisan tidak valid.');
        if (i > 0 && dates[i] <= dates[i - 1]) return bad('Tanggal putaran arisan harus berurutan dan tidak sama.');
      }
      out.schedule = 'dates';
      out.dates = dates;
    } else {
      return bad('Jadwal arisan harus bulanan atau per tanggal.');
    }
    if (raw.meId !== undefined && raw.meId !== null && raw.meId !== '') {
      if (typeof raw.meId !== 'string' || !memberIds.has(raw.meId)) return bad('Penanda "saya" harus salah satu anggota.');
      out.meId = raw.meId;
    }
    if (raw.rounds !== undefined && raw.rounds !== null) {
      if (typeof raw.rounds !== 'object' || Array.isArray(raw.rounds)) return bad('Data putaran arisan tidak valid.');
      const rounds = {};
      const keys = Object.keys(raw.rounds);
      for (const key of keys) {
        const idx = /^[1-9]\d{0,1}$/.test(key) ? Number(key) : 0;
        if (!idx || idx > members.length) return bad('Nomor putaran arisan tidak valid.');
        const r = raw.rounds[key];
        if (!r || typeof r !== 'object' || Array.isArray(r) || Object.keys(r).some((k) => k !== 'recipientId' && k !== 'paidIds')) {
          return bad('Data putaran arisan tidak valid.');
        }
        const round = {};
        if (r.recipientId !== undefined && r.recipientId !== null && r.recipientId !== '') {
          if (typeof r.recipientId !== 'string' || !memberIds.has(r.recipientId)) return bad('Penerima putaran harus anggota grup.');
          round.recipientId = r.recipientId;
        }
        if (r.paidIds !== undefined && r.paidIds !== null) {
          if (!Array.isArray(r.paidIds)) return bad('Daftar yang sudah bayar tidak valid.');
          const seen = new Set();
          for (const pid of r.paidIds) {
            if (typeof pid !== 'string' || !memberIds.has(pid) || seen.has(pid)) return bad('Daftar yang sudah bayar harus anggota grup tanpa ganda.');
            seen.add(pid);
          }
          if (seen.size) round.paidIds = members.map((m) => m.id).filter((id) => seen.has(id));
        }
        if (Object.keys(round).length) rounds[String(idx)] = round;
      }
      const sortedKeys = Object.keys(rounds).sort((a, b) => Number(a) - Number(b));
      if (sortedKeys.length) {
        out.rounds = {};
        sortedKeys.forEach((k) => { out.rounds[k] = rounds[k]; });
      }
    }
    return out;
  }

  function normalizeArisanGroups(raw, options) {
    const strict = Boolean(options && options.strict);
    const map = {};
    if (raw === undefined || raw === null) return { map, errors: [] };
    if (typeof raw !== 'object' || Array.isArray(raw)) {
      return { map, errors: strict ? ['Data arisan tidak valid.'] : [] };
    }
    const errors = [];
    const ids = Object.keys(raw);
    if (ids.length > ARISAN_MAX_GROUPS) errors.push('Terlalu banyak grup arisan (maks ' + ARISAN_MAX_GROUPS + ').');
    ids.slice(0, ARISAN_MAX_GROUPS).forEach((id) => {
      if (!validSettingId(id)) { errors.push('ID grup arisan tidak valid.'); return; }
      const clean = cleanArisanGroup(raw[id], strict, errors);
      if (clean) map[id] = clean;
    });
    if (settingJsonBytes(map) > ARISAN_MAX_BYTES) errors.push('Data arisan terlalu besar (maks 32 KB).');
    return { map, errors: strict ? errors : [] };
  }

  // PATCH per entri (bukan peta utuh): { <idKey>, <valueKey> | null }
  // atau { patches: [...] }. Nilai divalidasi strict lewat normalizer
  // petanya; null = hapus satu entri.
  // G4-L2 (audit 094): bila spec.allowAddOnly, bentuk
  // { patches: [...], addOnly: true } menandai tiap patch tambah-saja.
  // Dipakai restore: entri yang sudah ada di peta terkini dilewati dan
  // dilaporkan, tidak ditimpa. Hapus (null) tidak diterima di bentuk ini.
  function normalizeSettingMapPatch(raw, spec) {
    const fail = (msg) => ({ patches: [], errors: [msg] });
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fail(spec.invalidMsg);
    const many = hasOwn(raw, 'patches');
    const addOnly = hasOwn(raw, 'addOnly');
    if (addOnly && (!spec.allowAddOnly || !many || raw.addOnly !== true)) return fail(spec.invalidMsg);
    if (many && Object.keys(raw).length !== (addOnly ? 2 : 1)) return fail(spec.invalidMsg);
    const list = many ? raw.patches : [raw];
    if (!Array.isArray(list) || !list.length || list.length > spec.maxEntries) return fail(spec.invalidMsg);
    const errors = [];
    const patches = [];
    list.forEach((p) => {
      if (!p || typeof p !== 'object' || Array.isArray(p) || !hasOwn(p, spec.valueKey)
        || Object.keys(p).some((k) => k !== spec.idKey && k !== spec.valueKey)) {
        errors.push(spec.invalidMsg);
        return;
      }
      const id = typeof p[spec.idKey] === 'string' ? p[spec.idKey] : '';
      if (!validSettingId(id)) { errors.push(spec.idMsg); return; }
      if (p[spec.valueKey] === null) {
        if (addOnly) { errors.push(spec.invalidMsg); return; }
        patches.push({ [spec.idKey]: id, [spec.valueKey]: null });
        return;
      }
      const res = spec.normalize({ [id]: p[spec.valueKey] }, { strict: true });
      if (res.errors.length || !res.map[id]) { errors.push(...(res.errors.length ? res.errors : [spec.invalidMsg])); return; }
      patches.push(addOnly ? { [spec.idKey]: id, [spec.valueKey]: res.map[id], addOnly: true }
        : { [spec.idKey]: id, [spec.valueKey]: res.map[id] });
    });
    return { patches: errors.length ? [] : patches, errors };
  }
  // Peta hasil + id patch tambah-saja yang dilewati karena entrinya sudah
  // ada. Satu sumber aturan untuk server, demo, antrean offline, hidrasi.
  function applySettingMapPatchesReport(map, patches, idKey, valueKey, normalize) {
    const next = Object.assign({}, normalize(map).map);
    const skipped = [];
    (Array.isArray(patches) ? patches : []).forEach((p) => {
      if (!p || !validSettingId(p[idKey])) return;
      if (p.addOnly === true && hasOwn(next, p[idKey])) { skipped.push(p[idKey]); return; }
      if (p[valueKey] === null) delete next[p[idKey]];
      else next[p[idKey]] = p[valueKey];
    });
    return { map: next, skipped };
  }
  function applySettingMapPatches(map, patches, idKey, valueKey, normalize) {
    return applySettingMapPatchesReport(map, patches, idKey, valueKey, normalize).map;
  }

  const CREDIT_META_PATCH_SPEC = {
    idKey: 'walletId', valueKey: 'entry', maxEntries: CREDIT_META_MAX_ENTRIES,
    invalidMsg: 'Perubahan pengaturan dompet kredit tidak valid.', idMsg: 'ID dompet kredit tidak valid.',
    normalize: normalizeCreditWalletMeta, allowAddOnly: true
  };
  function normalizeCreditMetaPatch(raw) { return normalizeSettingMapPatch(raw, CREDIT_META_PATCH_SPEC); }
  function applyCreditMetaPatches(map, patches) {
    return applySettingMapPatches(map, patches, 'walletId', 'entry', normalizeCreditWalletMeta);
  }
  function skippedCreditMetaPatches(map, patches) {
    return applySettingMapPatchesReport(map, patches, 'walletId', 'entry', normalizeCreditWalletMeta).skipped;
  }

  // Review keamanan v3.30 (F3): data server yang dibaca longgar lalu
  // ditulis ulang tidak boleh kehilangan apa pun. Bila normalisasi
  // longgar membuang kunci/field berisi data (bentuk dari versi app
  // yang lebih baru), penyimpanan DIBATALKAN — fail closed. Nilai yang
  // hanya dikanonikkan (spasi, urutan, "7" -> 7) bukan kehilangan.
  const SETTING_NEWER_VERSION_MSG = 'Perbarui aplikasi dulu: data ini dibuat versi yang lebih baru.';
  function hasSettingData(v) {
    if (v === null || v === undefined || v === '') return false;
    if (Array.isArray(v)) return v.some(hasSettingData);
    if (typeof v === 'object') return Object.keys(v).some((k) => RESERVED_SETTING_IDS.indexOf(k) === -1 && hasSettingData(v[k]));
    return true;
  }
  function settingDataDropped(raw, normalized) {
    if (!hasSettingData(raw)) return false;
    if (Array.isArray(raw)) {
      if (!Array.isArray(normalized)) return true;
      return raw.some((v, i) => hasSettingData(v) && (i >= normalized.length || settingDataDropped(v, normalized[i])));
    }
    if (typeof raw === 'object') {
      if (!normalized || typeof normalized !== 'object' || Array.isArray(normalized)) return true;
      // Kunci cadangan (C1) tidak pernah bisa disimpan; diabaikan, bukan
      // dianggap data versi baru yang mengunci setting selamanya.
      return Object.keys(raw).some((k) => RESERVED_SETTING_IDS.indexOf(k) === -1 && hasSettingData(raw[k])
        && (!hasOwn(normalized, k) || settingDataDropped(raw[k], normalized[k])));
    }
    return normalized === undefined || normalized === null || normalized === '';
  }
  function newerVersionError() {
    const err = new Error(SETTING_NEWER_VERSION_MSG);
    err.code = 'MK_SETTING_NEWER';
    err.userMessage = SETTING_NEWER_VERSION_MSG;
    return err;
  }
  // Baca peta setting dari server untuk ditulis ulang: JSON rusak =
  // peta kosong (pemulihan, perilaku lama); bentuk yang tak dikenal =
  // lempar newerVersionError, tidak ada yang ditulis.
  function readSettingMapForWrite(rawValue, normalize) {
    let parsed = {};
    try { parsed = JSON.parse(rawValue || '{}'); } catch (_) { return {}; }
    const known = normalize(parsed).map;
    if (settingDataDropped(parsed, known)) throw newerVersionError();
    return known;
  }

  // Hash stabil (cyrb53, urutan kunci objek diabaikan) untuk mendeteksi
  // perubahan satu grup arisan di antara baca dan simpan (F4).
  function stableStringify(v) {
    if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']';
    if (v && typeof v === 'object') {
      return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + stableStringify(v[k])).join(',') + '}';
    }
    return JSON.stringify(v === undefined ? null : v);
  }
  function stableHash(str) {
    let h1 = 0xdeadbeef;
    let h2 = 0x41c6ce57;
    const s = String(str);
    for (let i = 0; i < s.length; i += 1) {
      const ch = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  }
  function arisanGroupHash(group) { return group ? stableHash(stableStringify(group)) : ''; }

  // PATCH arisan (F4). Dua bentuk per grup:
  //   { groupId, group | null, baseHash } — ganti/hapus grup utuh (form
  //     Edit, Hapus). baseHash = hash grup saat dibaca; server menolak
  //     bila grup di server sudah berbeda. Grup baru: baseHash null.
  //   { groupId, round: { index, recipientId?, addPaid?, removePaid? } }
  //     — delta satu putaran, DIGABUNG di server di atas grup terkini,
  //     jadi centang dari dua perangkat tidak saling menimpa.
  // Centang setoran (yang paling sering) memakai delta; edit struktur
  // grup tidak bisa dinyatakan sebagai delta, jadi memakai baseHash.
  const ARISAN_CONFLICT_MSG = 'Data arisan berubah di perangkat lain, muat ulang lalu coba lagi.';
  const ARISAN_MAX_PATCHES = ARISAN_MAX_GROUPS + ARISAN_MAX_MEMBERS;
  const ARISAN_HASH_RE = /^[0-9a-z]{1,16}$/;
  const ARISAN_ROUND_DELTA_FIELDS = ['index', 'recipientId', 'addPaid', 'removePaid'];
  function arisanConflictError() {
    const err = new Error(ARISAN_CONFLICT_MSG);
    err.code = 'MK_ARISAN_CONFLICT';
    err.userMessage = ARISAN_CONFLICT_MSG;
    return err;
  }
  function cleanArisanRoundDelta(raw, errors) {
    const bad = (msg) => { errors.push(msg); return null; };
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)
      || Object.keys(raw).some((k) => ARISAN_ROUND_DELTA_FIELDS.indexOf(k) === -1)) {
      return bad('Perubahan putaran arisan tidak valid.');
    }
    if (!Number.isInteger(raw.index) || raw.index < 1 || raw.index > ARISAN_MAX_MEMBERS) return bad('Nomor putaran arisan tidak valid.');
    const out = { index: raw.index };
    if (hasOwn(raw, 'recipientId')) {
      if (raw.recipientId !== null && (typeof raw.recipientId !== 'string' || !ARISAN_MEMBER_ID_RE.test(raw.recipientId))) {
        return bad('Penerima putaran harus anggota grup.');
      }
      out.recipientId = raw.recipientId;
    }
    for (const key of ['addPaid', 'removePaid']) {
      if (raw[key] === undefined) continue;
      if (!Array.isArray(raw[key]) || raw[key].length > ARISAN_MAX_MEMBERS) return bad('Daftar setoran putaran tidak valid.');
      const seen = new Set();
      for (const id of raw[key]) {
        if (typeof id !== 'string' || !ARISAN_MEMBER_ID_RE.test(id) || seen.has(id)) return bad('Daftar setoran putaran tidak valid.');
        seen.add(id);
      }
      if (seen.size) out[key] = Array.from(seen);
    }
    if (out.addPaid && out.removePaid && out.addPaid.some((id) => out.removePaid.indexOf(id) !== -1)) {
      return bad('Daftar setoran putaran tidak valid.');
    }
    if (!hasOwn(out, 'recipientId') && !out.addPaid && !out.removePaid) return bad('Perubahan putaran arisan kosong.');
    return out;
  }
  function normalizeArisanPatch(raw) {
    const invalid = 'Perubahan grup arisan tidak valid.';
    const fail = (msg) => ({ patches: [], errors: [msg] });
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fail(invalid);
    const many = hasOwn(raw, 'patches');
    if (many && Object.keys(raw).length !== 1) return fail(invalid);
    const list = many ? raw.patches : [raw];
    if (!Array.isArray(list) || !list.length || list.length > ARISAN_MAX_PATCHES) return fail(invalid);
    const errors = [];
    const patches = [];
    list.forEach((p) => {
      const isRound = p && typeof p === 'object' && hasOwn(p, 'round');
      const isGroup = p && typeof p === 'object' && hasOwn(p, 'group');
      if (!p || typeof p !== 'object' || Array.isArray(p) || isRound === isGroup
        || Object.keys(p).some((k) => k !== 'groupId' && k !== (isRound ? 'round' : 'group') && (isRound || k !== 'baseHash'))) {
        errors.push(invalid);
        return;
      }
      const id = typeof p.groupId === 'string' ? p.groupId : '';
      if (!validSettingId(id)) { errors.push('ID grup arisan tidak valid.'); return; }
      if (isRound) {
        const delta = cleanArisanRoundDelta(p.round, errors);
        if (delta) patches.push({ groupId: id, round: delta });
        return;
      }
      const baseHash = p.baseHash === undefined || p.baseHash === null ? null : p.baseHash;
      if (baseHash !== null && (typeof baseHash !== 'string' || !ARISAN_HASH_RE.test(baseHash))) { errors.push(invalid); return; }
      if (p.group === null) { patches.push({ groupId: id, group: null, baseHash }); return; }
      const res = normalizeArisanGroups({ [id]: p.group }, { strict: true });
      if (res.errors.length || !res.map[id]) { errors.push(...(res.errors.length ? res.errors : [invalid])); return; }
      patches.push({ groupId: id, group: res.map[id], baseHash });
    });
    return { patches: errors.length ? [] : patches, errors };
  }
  // Gabungkan delta satu putaran ke grup terkini. Putaran/anggota yang
  // sudah tidak ada (diubah perangkat lain) = konflik, bukan ditebak.
  function mergeArisanRound(group, delta) {
    const members = group.members.map((m) => m.id);
    const known = new Set(members);
    if (delta.index > members.length) throw arisanConflictError();
    const ids = [].concat(delta.addPaid || [], delta.removePaid || [], typeof delta.recipientId === 'string' ? [delta.recipientId] : []);
    if (ids.some((id) => !known.has(id))) throw arisanConflictError();
    const next = JSON.parse(JSON.stringify(group));
    const key = String(delta.index);
    const rounds = next.rounds || {};
    const cur = rounds[key] || {};
    const paid = new Set(Array.isArray(cur.paidIds) ? cur.paidIds : []);
    (delta.addPaid || []).forEach((id) => paid.add(id));
    (delta.removePaid || []).forEach((id) => paid.delete(id));
    const round = {};
    let recipient = cur.recipientId || null;
    if (hasOwn(delta, 'recipientId')) recipient = delta.recipientId;
    if (recipient && recipient !== members[delta.index - 1]) round.recipientId = recipient;
    const ordered = members.filter((id) => paid.has(id));
    if (ordered.length) round.paidIds = ordered;
    if (Object.keys(round).length) rounds[key] = round; else delete rounds[key];
    if (Object.keys(rounds).length) {
      next.rounds = {};
      Object.keys(rounds).sort((a, b) => Number(a) - Number(b)).forEach((k) => { next.rounds[k] = rounds[k]; });
    } else delete next.rounds;
    return next;
  }
  // Terapkan patch di atas peta terkini; konflik = lempar
  // arisanConflictError (tidak ada sebagian yang ditulis).
  function applyArisanPatches(map, patches) {
    const next = Object.assign({}, normalizeArisanGroups(map).map);
    (Array.isArray(patches) ? patches : []).forEach((p) => {
      if (!p || !validSettingId(p.groupId)) return;
      const cur = hasOwn(next, p.groupId) ? next[p.groupId] : undefined;
      if (p.round) {
        if (!cur) throw arisanConflictError();
        next[p.groupId] = mergeArisanRound(cur, p.round);
        return;
      }
      const base = p.baseHash || null;
      if (p.group === null) {
        if (!cur) return;
        if (base !== arisanGroupHash(cur)) throw arisanConflictError();
        delete next[p.groupId];
        return;
      }
      if (cur ? base !== arisanGroupHash(cur) : base !== null) throw arisanConflictError();
      next[p.groupId] = p.group;
    });
    return next;
  }


  // Satu daftar aktif per kategori. ID stabil juga berlaku saat dipulihkan.
  const shoppingId = name => 'shop_' + stableHash(name);
  const shoppingHash = plan => plan ? stableHash(stableStringify(plan)) : null;
  const shoppingError = 'Periksa kategori, menu, jumlah dan harga belanja.';
  function normalizeShoppingPlans(raw) {
    const map = {}, errors = [];
    const text = (v, max) => typeof v === 'string' && v.length <= max && !/[\x00-\x1f]/.test(v);
    const count = (v, max) => Number.isSafeInteger(v) && v > 0 && v <= max;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { map, errors: [shoppingError] };
    for (const [id,p] of Object.entries(raw)) {
      if (!p || !text(p.name,120) || !p.name.trim() || id !== shoppingId(p.name) ||
          !count(p.people,100) || !Array.isArray(p.meals) || p.meals.length !== 7 ||
          !Array.from(p.meals).every(v => text(v,100)) ||
          !Array.isArray(p.items) || !count(p.items.length,40) ||
          !Array.from(p.items).every(i => i && text(i.label,64) && i.label.trim() &&
            count(i.qty,999) && count(i.price,999999999) && typeof i.done === 'boolean')) {
        errors.push(shoppingError);
        continue;
      }
      map[id] = { name:p.name, people:p.people, meals:p.meals.slice(),
        items:p.items.map(({label,qty,price,done}) => ({label,qty,price,done})) };
    }
    if (Object.keys(map).length > 20 || settingJsonBytes(map) > 32768) errors.push('Maksimal 20 daftar belanja atau 32 KB.');
    return { map, errors };
  }
  function normalizeShoppingPatch(raw) {
    const list = Array.isArray(raw?.patches) ? raw.patches : [raw];
    const patches = [], errors = [];
    if (!list.length || list.length > 20) return {patches, errors:[shoppingError]};
    for (const p of list) {
      const id = p?.planId;
      const baseHash = p?.baseHash ?? null;
      if (!validSettingId(id) || !/^shop_[a-z0-9]+$/.test(id) ||
          (baseHash !== null && (typeof baseHash !== 'string' || !/^[a-z0-9]{1,16}$/.test(baseHash)))) {
        errors.push(shoppingError); continue;
      }
      const plan = p.plan === null ? null : normalizeShoppingPlans({[id]:p.plan}).map[id];
      if (plan === undefined || (!plan && !baseHash)) { errors.push(shoppingError); continue; }
      patches.push({planId:id,plan,baseHash});
    }
    return {patches, errors};
  }
  function applyShoppingPatches(current, patches) {
    const next = {...current};
    for (const {planId,plan,baseHash = null} of patches) {
      if (stableStringify(next[planId] || null) === stableStringify(plan)) continue;
      if (shoppingHash(next[planId]) !== baseHash) {
        throw Object.assign(new Error('Daftar berubah di perangkat lain. Muat ulang sebelum menyimpan.'), {code:'MK_SHOPPING_CONFLICT'});
      }
      if (plan) next[planId] = plan;
      else delete next[planId];
    }
    return next;
  }
  function shoppingTotals(plan, remaining) {
    const total = plan.items.reduce((n,i) => n + i.qty*i.price, 0);
    const checked = plan.items.reduce((n,i) => n + (i.done ? i.qty*i.price : 0), 0);
    return {total, checked, after:remaining-total, daily:Math.floor(Math.max(0,remaining)/7/plan.people)};
  }

  const api = {
    shoppingId, shoppingHash, shoppingTotals, normalizeShoppingPlans, normalizeShoppingPatch, applyShoppingPatches,
    DEFAULT_AUTO_CATEGORY_RULES, extractTags, summarizeTags, applyAutoCategoryRules,
    normalizeCategoryRules, matchCategoryRule, explainAutoCategory, suggestCategoryRules, computePeriodIncome,
    CATEGORY_RULE_MAX,
    CATEGORY_ICON_CHOICES, normalizeCategoryIcons, cleanCategoryEmoji,
    parseQuickTxInput, buildFrequentTemplates, normalizeQuickTemplates, sortQuickTemplates,
    QUICK_TEMPLATE_MAX, computeAnnualRecap, compareTwoPeriods,
    normalizeSubscriptionTracker, detectSubscriptionPatterns,
    confirmSubscriptionProposal, dismissSubscriptionProposal,
    removeConfirmedSubscription, buildSubscriptionSummary,
    subscriptionMonthlyEquivalent, subscriptionPriceChange,
    subscriptionPatternKey, normalizeSubscriptionNote,
    SUBSCRIPTION_CONFIRMED_MAX, SUBSCRIPTION_DISMISSED_MAX,
    normalizeZakatSettings, zakatDefaultSettings, isZakatCategory, resolveZakatCategory,
    zakatIncomeFromTransactions, computeZakatIncome, computeZakatMaal,
    zakatMaalFromData, zakatHistorySummary, zakatHaulStatus,
    zakatGoldPricePerGramFromPaxg, resolveZakatGoldPrice, zakatGoldCacheFresh,
    ZAKAT_CATEGORY, ZAKAT_NISAB_GOLD_GRAMS, ZAKAT_RATE, ZAKAT_GRAMS_PER_TROY_OUNCE,
    normalizeReminderSettings, reminderDefaultSettings, anyReminderOn,
    REMINDER_HOURS_WIB, REMINDER_DEFAULT_HOUR_WIB,
    normalizeGoalGoldGrams, normalizeGoalGoldPatch, applyGoalGoldPatches, pruneGoalGoldMap,
    goalGoldAssetPrice, resolveGoalGoldPrice,
    goalGoldTargetAmount, goalGoldProgress, cleanGoalGoldGrams, cleanGoalGoldPrice,
    GOAL_GOLD_MAX_GRAMS, GOAL_GOLD_MAX_ENTRIES,
    normalizeCreditWalletMeta, normalizeCreditMetaPatch, applyCreditMetaPatches, skippedCreditMetaPatches,
    normalizeArisanGroups, normalizeArisanPatch, applyArisanPatches, mergeArisanRound,
    arisanGroupHash, stableHash, stableStringify, settingDataDropped, readSettingMapForWrite,
    SETTING_NEWER_VERSION_MSG, ARISAN_CONFLICT_MSG,
    CREDIT_META_MAX_ENTRIES, CREDIT_META_MAX_INTEREST_PCT,
    ARISAN_MAX_GROUPS, ARISAN_MAX_MEMBERS, ARISAN_MAX_NAME, ARISAN_MAX_BYTES,
    simulateDebtPayoff, simulateCompoundGrowth, simulateInstallmentVsCash, computePortfolioRebalance
  };
  root.FinancePro = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
