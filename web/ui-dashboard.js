// @depends-on: error-messages.js, riwayat-log.js, ui-state.js, ui-motion.js
/* global DB, FinanceAnalysis, Swal, callServer, refreshFromServer, formatRupiah, formatMoney, formatTxMoney, txCurrencyOf, formatShortIDR, escapeHtmlJS, escapeAttrJS, renderHtml, formatNominalInputValue, parseFormattedNominal, bindNominalInputs, getSwalClass, showActionError, isInPeriod, getPeriodLabel, getPeriodRange, walletBalances, walletOptions, localToday, openForm, renderAssets, renderDashTrendSparkline, renderStartHereCard, computeBudgetStripInfo, t, mkActionAttrs */
/* ============================================================
   DASHBOARD & FINANCIAL GOALS
   ============================================================ */
(function (root) {
  'use strict';

  // S3: satu predikat arus IDR (core) + fallback lokal identik bila
  // core belum termuat (tes vm parsial) — bukan startsWith case-sensitive.
  function isCountableFlow(tx) {
    const core = root.FinanceAnalysisCore;
    if (core && typeof core.isCountableFlowTx === 'function') return core.isCountableFlowTx(tx, DB.wallets || []);
    const cat = String((tx && tx.kategori) || '').trim().toLowerCase();
    if (/^(utang|piutang)/.test(cat) || cat === 'penyesuaian saldo') return false;
    const cur = String((tx && tx.currency) || '').toUpperCase();
    if (cur) return cur === 'IDR';
    const w = (DB.wallets || []).find((x) => x && String(x.id) === String(tx && tx.walletId));
    return !w || String(w.currency || 'IDR').toUpperCase() === 'IDR';
  }
  function isDebtRow(tx) {
    const core = root.FinanceAnalysisCore;
    if (core && typeof core.isDebtCategory === 'function') return core.isDebtCategory(tx && tx.kategori);
    return /^(utang|piutang)/i.test(String((tx && tx.kategori) || '').trim());
  }

  function computeDashboardTotals() {
    let saldoKas = 0;
    let utangTotal = 0;
    let piutangTotal = 0;
    if (root.FinanceAnalysisCore?.aggregateWalletAndPeriodFlows) {
      const period = /^\d{4}-\d{2}$/.test(DB.currentPeriod || '') ? DB.currentPeriod : '2000-01';
      // Tambal lag 2: flows ter-cache per versi data, dibagi
      // dengan runway/widget — bukan pindai ulang tiap panel.
      const flows = root.mkAgg ? root.mkAgg.flows(period)
        : root.FinanceAnalysisCore.aggregateWalletAndPeriodFlows(DB.transactions || [], DB.wallets || [], DB.transfers || [], period, DB.payrollDay || 1);
      // v3.40: tagihan kartu kredit/PayLater dihitung di Utang Saya,
      // bukan memotong Uang Aktif (headlineTotals di core).
      const head = typeof root.FinanceAnalysisCore.headlineTotals === 'function'
        ? root.FinanceAnalysisCore.headlineTotals(flows, 0) : null;
      saldoKas = head ? head.saldoKas : flows.walletsTotal;
      utangTotal = head ? head.utangTotal : flows.utangTotal;
      piutangTotal = flows.piutangTotal;
    } else {

    DB.transactions.forEach((tx) => {
      const isPiutang = /^piutang/i.test(String(tx.kategori));
      const isUtang = !isPiutang && /^utang/i.test(String(tx.kategori));
      if (/^(?:Utang#[AU]|Piutang#P): .+$/.test(String(tx.kategori))) {
        if (tx.tipe === 'Pengeluaran') saldoKas -= tx.nominal;
        else if (isPiutang) saldoKas += tx.nominal;
      } else if (isUtang) {
        if (tx.tipe === 'Pemasukan') {
          utangTotal += tx.nominal;
        } else {
          utangTotal -= tx.nominal;
          saldoKas -= tx.nominal;
        }
      } else if (isPiutang) {
        if (tx.tipe === 'Pengeluaran') {
          piutangTotal += tx.nominal;
          saldoKas -= tx.nominal;
        } else {
          piutangTotal -= tx.nominal;
          saldoKas += tx.nominal;
        }
      } else if (tx.tipe === 'Pemasukan') {
        saldoKas += tx.nominal;
      } else {
        saldoKas -= tx.nominal;
      }
    });

    if (DB.wallets && DB.wallets.length) {
      const wb = walletBalances();
      saldoKas = Object.keys(wb).reduce((a, k) => a + wb[k], 0);
    }

    }
    const totalInvestasi = DB.assets.reduce((a, b) => a + Number(b.value || 0), 0);
    const netWorth = saldoKas + totalInvestasi + piutangTotal - utangTotal;
    return { saldoKas, utangTotal, piutangTotal, totalInvestasi, netWorth };
  }

  // Gelombang 1 v3.27: ikon + warna per kategori (dulu semua baris
  // ph-receipt). Ikon WAJIB ada di subset Phosphor regular
  // (web/phosphor-subset/regular/style.css; subset tidak bisa dibuat
  // ulang tanpa fontTools) — tests/wave7d-performa.test.js menjaga.
  // Urutan penting: grup pertama yang cocok menang.
  const TX_CATEGORY_GROUPS = [
    { key: 'penyesuaian', re: /penyesuaian|koreksi saldo|adjust/, icon: 'scales', tint: 'text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-500/15' },
    { key: 'transfer', re: /transfer|tarik tunai|top ?up/, icon: 'arrows-left-right', tint: 'text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-500/15' },
    { key: 'gaji', re: /gaji|salary|payroll|\bthr\b|upah|honor|\bfee\b|komisi|bonus|insentif/, icon: 'money', tint: 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/10' },
    { key: 'investasi', re: /investasi|saham|reksa|obligasi|deposito|dividen|kripto|crypto|bitcoin/, icon: 'chart-line-up', tint: 'text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-500/10' },
    { key: 'emas', re: /\bemas\b|logam mulia|\bgold\b/, icon: 'coins', tint: 'text-yellow-700 dark:text-yellow-300 bg-yellow-50 dark:bg-yellow-500/10' },
    { key: 'tabungan', re: /tabung|saving|dana darurat/, icon: 'piggy-bank', tint: 'text-cyan-700 dark:text-cyan-300 bg-cyan-50 dark:bg-cyan-500/10' },
    { key: 'zakat', re: /zakat|sedekah|infa[qk]|donasi|amal|sumbangan|hadiah|kado|sosial/, icon: 'hand-coins', tint: 'text-purple-700 dark:text-purple-300 bg-purple-50 dark:bg-purple-500/10' },
    { key: 'makan', re: /makan|minum|kuliner|food|jajan|resto|kopi|snack|groceries|sembako|dapur/, icon: 'receipt', tint: 'text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10' },
    { key: 'transport', re: /transport|bensin|\bbbm\b|parkir|\btol\b|ojek|ojol|kendaraan|motor|mobil|kereta|\bkrl\b|\bmrt\b|\bbus\b|pesawat/, icon: 'gauge', tint: 'text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-500/10' },
    { key: 'pulsa', re: /pulsa|paket data|kuota|telepon|\bhp\b|gadget/, icon: 'device-mobile', tint: 'text-cyan-700 dark:text-cyan-300 bg-cyan-50 dark:bg-cyan-500/10' },
    { key: 'tagihan', re: /tagihan|listrik|\bpln\b|\bair\b|pdam|internet|wifi|indihome|bpjs|iuran|langganan/, icon: 'file-text', tint: 'text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-500/10' },
    { key: 'rumah', re: /rumah|sewa|\bkos\b|kost|kontrakan|\bkpr\b|perabot/, icon: 'key', tint: 'text-stone-700 dark:text-stone-300 bg-stone-100 dark:bg-stone-500/15' },
    { key: 'belanja', re: /belanja|shopping|pakaian|baju|fashion|elektronik|marketplace|kosmetik/, icon: 'tag', tint: 'text-pink-700 dark:text-pink-300 bg-pink-50 dark:bg-pink-500/10' },
    { key: 'kesehatan', re: /sehat|obat|dokter|klinik|apotek|rumah sakit|medis|asuransi/, icon: 'shield-check', tint: 'text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-500/10' },
    { key: 'hiburan', re: /hiburan|film|bioskop|musik|game|netflix|spotify|streaming|liburan|wisata|hobi/, icon: 'music-notes', tint: 'text-violet-700 dark:text-violet-300 bg-violet-50 dark:bg-violet-500/10' },
    { key: 'pendidikan', re: /pendidikan|sekolah|kuliah|kursus|\bbuku\b|\bles\b|\bspp\b|edukasi/, icon: 'lightbulb', tint: 'text-orange-700 dark:text-orange-300 bg-orange-50 dark:bg-orange-500/10' },
    { key: 'keluarga', re: /keluarga|\banak\b|orang tua|ortu|istri|suami|arisan/, icon: 'users', tint: 'text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-500/10' },
    { key: 'servis', re: /servis|service|darurat|perbaikan|bengkel/, icon: 'gear', tint: 'text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-500/15' }
  ];
  // Kategori bawaan aturan otomatis (finance-pro.js) -> grup di atas.
  const AUTO_RULE_GROUP = { Makanan: 'makan', Tagihan: 'tagihan', Transportasi: 'transport', Belanja: 'belanja', Kesehatan: 'kesehatan', Hiburan: 'hiburan', Gaji: 'gaji' };
  let autoRuleMatchers = null;
  // Kata kunci per kata utuh (\b): "rs" tidak boleh cocok di "kursus".
  function autoRuleGroup(cat) {
    if (!autoRuleMatchers) {
      const rules = (root.FinancePro && root.FinancePro.DEFAULT_AUTO_CATEGORY_RULES) || [];
      if (!rules.length) return '';
      autoRuleMatchers = rules.filter((r) => AUTO_RULE_GROUP[r.category]).map((r) => {
        try { return { re: new RegExp('\\b(?:' + r.keyword + ')\\b'), key: AUTO_RULE_GROUP[r.category] }; } catch (_) { return null; }
      }).filter(Boolean);
    }
    const hit = autoRuleMatchers.find((m) => m.re.test(cat));
    return hit ? hit.key : '';
  }
  // Hasil di-cache per kategori+tipe: render 5.000 baris hanya
  // menguji regex sekali per kategori unik.
  // Gelombang 2 v3.28: cache dibuang saat peta ikon pilihan pengguna
  // berganti (refreshFromServer/muat awal selalu memasang objek baru).
  const txVisualCache = new Map();
  let txVisualIcons = null;
  // Ikon/emoji pilihan pengguna untuk kategori ini (DB.categoryIcons,
  // dipilih di Kelola Kategori) — null bila tidak ada.
  function customCategoryIcon(kategori, tipe) {
    const all = (typeof DB !== 'undefined' && DB && DB.categoryIcons) || null;
    const map = all && all[tipe === 'Pemasukan' ? 'pemasukan' : 'pengeluaran'];
    const entry = map && Object.prototype.hasOwnProperty.call(map, kategori) ? map[kategori] : null;
    if (!entry || typeof entry !== 'object') return null;
    if (entry.emoji) return { emoji: String(entry.emoji) };
    return entry.icon ? { icon: String(entry.icon) } : null;
  }
  function txCategoryVisual(kategori, tipe) {
    const icons = (typeof DB !== 'undefined' && DB && DB.categoryIcons) || null;
    if (icons !== txVisualIcons) { txVisualCache.clear(); txVisualIcons = icons; }
    const cacheKey = String(tipe || '') + '|' + String(kategori || '');
    const cached = txVisualCache.get(cacheKey);
    if (cached) return cached;
    const cat = String(kategori || '').trim().toLowerCase();
    let group = cat ? TX_CATEGORY_GROUPS.find((g) => g.re.test(cat)) : null;
    if (!group && cat) {
      const key = autoRuleGroup(cat);
      if (key) group = TX_CATEGORY_GROUPS.find((g) => g.key === key) || null;
    }
    const isIn = tipe === 'Pemasukan';
    const base = group
      ? { key: group.key, icon: group.icon, tint: group.tint }
      : {
        key: '',
        icon: isIn ? 'arrow-down-left' : 'receipt',
        tint: isIn ? 'text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/10' : 'text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-500/10'
      };
    // Pilihan pengguna menang atas ikon tebakan; warna/kunci grup tetap.
    const custom = customCategoryIcon(String(kategori || ''), tipe);
    const visual = custom ? Object.assign({}, base, { icon: custom.icon || base.icon, emoji: custom.emoji || '' }) : base;
    if (txVisualCache.size > 500) txVisualCache.clear();
    txVisualCache.set(cacheKey, visual);
    return visual;
  }

  // SATU pembangun baris transaksi untuk Dashboard (Transaksi Terakhir),
  // Histori render penuh (renderDashboard) dan Histori tersaring
  // (filterHistoriView, ui-feat-analytics.js lewat root.buildTxRowHtml).
  // Dulu dua salinan yang beda diam-diam (latar gelap, radius ikon,
  // tanda +/−, nama dompet). Warna ikon dari kategori; colClass hanya
  // untuk nominal (hijau masuk / merah keluar).
  function buildDashTxItemHtml(tx, colClass) {
    const safeCatHtml = escapeHtmlJS(tx.kategori);
    const visual = txCategoryVisual(tx.kategori, tx.tipe);
    // FASE A2 (saran 6): nominal memakai tanda +/− (dulu hanya warna).
    const sign = tx.tipe === 'Pemasukan' ? '+' : '−';
    const dateText = escapeHtmlJS(typeof formatTanggalLokal === 'function' ? formatTanggalLokal(tx.tanggal) : String(tx.tanggal).substring(5));
    // Nama dompet hanya bila dompetnya lebih dari satu (tanpa itu derau).
    const wallets = (typeof DB !== 'undefined' && DB && DB.wallets) || [];
    const walletText = wallets.length > 1 && typeof root.walletName === 'function' ? root.walletName(tx.walletId) : '';
    const meta = dateText + ' · ' + escapeHtmlJS(tx.keterangan || '-') + (walletText ? ' · ' + escapeHtmlJS(walletText) : '');
    // Audit tampilan 27 Des 2026: baris ringkas satu baris (ikon,
    // nama, tanggal, nominal). Gelombang 2 v3.28: aksi salin/ubah/hapus
    // TIDAK lagi dibangun per baris — tombol ⋯ membuka SATU laci aksi
    // bersama (#mkTxActions) yang diisi sesuai baris ini (data-tx-id).
    const rowId = escapeAttrJS(String(tx.id == null ? '' : tx.id));
    return `
      <div class="mk-tx-row relative flex flex-wrap items-center justify-between gap-2 sm:gap-2.5 px-2.5 py-2.5 sm:p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-100 dark:border-slate-800 mb-1.5 sm:mb-2 hover:border-slate-300 dark:hover:border-slate-600 transition-colors" data-tx-id="${rowId}" data-tx-cat="${visual.key || 'lain'}">
        <div class="mk-tx-main flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
          ${txIconHtml(visual)}
          <div class="min-w-0 flex-1">
            <p class="text-sm font-bold text-slate-800 dark:text-white truncate" title="${safeCatHtml}">${safeCatHtml}</p>
            <p class="text-xs text-slate-500 dark:text-slate-400 truncate" title="${meta}">${meta}</p>
          </div>
        </div>
        <div class="mk-tx-side flex flex-col items-end gap-1.5 sm:flex-row sm:items-center sm:gap-2 shrink-0 ml-auto">
          ${root.mkReceipt ? root.mkReceipt.thumbHtml(tx) : ''}
          <p class="mk-tx-amount ${colClass} font-bold text-xs sm:text-sm tabular-nums whitespace-nowrap">${sign}${(typeof formatTxMoney === 'function' ? formatTxMoney(tx) : formatRupiah(tx.nominal).replace(',00', ''))}</p>
        </div>
        ${txMoreButtonHtml(tx.kategori)}
      </div>`;
  }

  // Ikon kategori baris: ikon Phosphor atau emoji pilihan pengguna.
  function txIconHtml(visual) {
    const glyph = visual.emoji
      ? `<span class="mk-tx-emoji text-lg leading-none" aria-hidden="true">${escapeHtmlJS(visual.emoji)}</span>`
      : `<i class="ph ph-${visual.icon} text-lg" aria-hidden="true"></i>`;
    return `<div class="mk-tx-icon w-9 h-9 sm:w-10 sm:h-10 rounded-xl flex items-center justify-center shrink-0 ${visual.tint}">${glyph}</div>`;
  }

  // Tombol ⋯ pembuka laci aksi bersama. Di HP selalu tampil; di
  // desktop tampil saat hover/fokus baris (hover juga memasang bilah
  // aksi langsung di baris, lihat bindTxActionHover).
  function txMoreButtonHtml(kategori) {
    const label = escapeHtmlJS(t('tx.more_actions') + ' ' + String(kategori || ''));
    return `<button type="button" class="mk-tx-more w-11 h-11 -mr-2.5 sm:-mr-1 rounded-xl text-slate-500 dark:text-slate-400 flex items-center justify-center shrink-0" data-action="toggleTxActions" data-args='["$this"]' aria-expanded="false" aria-haspopup="true" aria-controls="mkTxActions" aria-label="${label}" title="${label}"><i class="ph ph-dots-three text-xl" aria-hidden="true"></i></button>`;
  }

  // ============================================================
  // v3.40 (Gelombang 4): baris LOG TRANSFER — mutasi antardompet,
  // tarik tunai, bayar tagihan kartu, top-up investasi dari Aset.
  // Dipakai Transaksi Terakhir dan kartu "Mutasi & Investasi"
  // Histori. Sengaja netral: tanpa tanda +/−, bingkai putus-putus
  // di atas kartu putih (baris transaksi berlatar abu), nominal
  // warna teks biasa. Laci aksi bersama mengenali baris ini dari
  // data-tf-id dan memasang aksi transfer (detail/salin/hapus),
  // bukan aksi transaksi.
  // ============================================================
  const TF_NEUTRAL_TINT = 'text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-500/15';
  const TF_VISUAL = {
    transfer: { icon: 'arrows-left-right', tint: TF_NEUTRAL_TINT },
    tarik_tunai: { icon: 'money', tint: TF_NEUTRAL_TINT },
    bayar_kartu: { icon: 'credit-card', tint: TF_NEUTRAL_TINT },
    investasi: { icon: 'chart-line-up', tint: 'text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-500/10' }
  };
  const TF_LABEL_KEYS = {
    transfer: 'tf.kind_transfer',
    tarik_tunai: 'tf.kind_tarik_tunai',
    bayar_kartu: 'tf.kind_bayar_kartu',
    investasi: 'tf.kind_investasi'
  };
  function riwayatLib() { return root.mkRiwayatLog || null; }
  function transferLabel(subtype) { return t(TF_LABEL_KEYS[subtype] || TF_LABEL_KEYS.transfer); }
  // Peta id -> dompet, dibangun ulang hanya bila array dompet atau
  // versi data (mkAgg) berganti; render Histori tidak .find per baris.
  let tfWalletCache = { src: null, version: -1, map: new Map() };
  function transferWalletMap() {
    const ws = (typeof DB !== 'undefined' && DB && DB.wallets) || [];
    const version = root.mkAgg && typeof root.mkAgg.version === 'function' ? root.mkAgg.version() : 0;
    if (tfWalletCache.src !== ws || tfWalletCache.version !== version) {
      const lib = riwayatLib();
      tfWalletCache = { src: ws, version, map: lib ? lib.walletMapOf(ws) : new Map(ws.map((w) => [String(w.id), w])) };
    }
    return tfWalletCache.map;
  }
  function transferSubtypeOf(x, map) {
    const lib = riwayatLib();
    if (lib) return lib.transferSubtype(x, map);
    return x && (x.kind === 'investasi' || !x.toWallet) ? 'investasi' : 'transfer';
  }
  function transferRoute(x, map) {
    const nameOf = (id) => { const w = map.get(String(id)); return w ? String(w.name || '') : '-'; };
    return { from: nameOf(x.fromWallet), to: x.toWallet ? nameOf(x.toWallet) : t('tf.to_investasi') };
  }
  function transferMoney(amount, x, map) {
    const lib = riwayatLib();
    const cur = lib ? lib.transferFromCurrency(x, map) : 'IDR';
    return typeof formatMoney === 'function' ? formatMoney(amount, cur) : formatRupiah(amount).replace(',00', '');
  }
  function transferById(id) {
    const list = (typeof DB !== 'undefined' && DB && DB.transfers) || [];
    return list.find((x) => x && String(x.id) === String(id)) || null;
  }

  function buildTransferRowHtml(x) {
    const map = transferWalletMap();
    const sub = transferSubtypeOf(x, map);
    const visual = TF_VISUAL[sub] || TF_VISUAL.transfer;
    const route = transferRoute(x, map);
    const routeText = route.from + ' → ' + route.to;
    const dateText = typeof formatTanggalLokal === 'function' ? formatTanggalLokal(x.tanggal) : String(x.tanggal || '').substring(5);
    const fee = Number(x.fee) || 0;
    const metaParts = [dateText, transferLabel(sub)];
    if (fee > 0) metaParts.push(t('tf.fee_short').replace('{fee}', transferMoney(fee, x, map)));
    if (x.keterangan) metaParts.push(String(x.keterangan));
    const meta = escapeHtmlJS(metaParts.join(' · '));
    const rowId = escapeAttrJS(String(x.id == null ? '' : x.id));
    // HP (< 640px): judul ~120px tidak muat "asal → tujuan" — judul
    // jadi "Ke <tujuan>" dan asal pindah ke awal baris kedua. Desktop:
    // rute utuh "asal → tujuan" di judul.
    const fromName = escapeHtmlJS(route.from);
    const titleHtml = `<span class="hidden sm:inline">${fromName} <span aria-hidden="true">→</span><span class="sr-only">${escapeHtmlJS(t('tf.to_word'))}</span> </span><span class="sm:hidden">${escapeHtmlJS(t('tf.to_prefix'))} </span>${escapeHtmlJS(route.to)}`;
    const metaHtml = `<span class="sm:hidden">${escapeHtmlJS(t('tf.from_prefix'))} ${fromName} · </span>${meta}`;
    return `
      <div class="mk-tx-row mk-tf-row relative flex flex-wrap items-center justify-between gap-2 sm:gap-2.5 px-2.5 py-2.5 sm:p-3 rounded-2xl bg-white dark:bg-slate-900/60 border border-dashed border-slate-300 dark:border-slate-700 mb-1.5 sm:mb-2 hover:border-slate-400 dark:hover:border-slate-500 transition-colors" data-tf-id="${rowId}" data-tf-kind="${sub}">
        <div class="mk-tx-main flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
          <div class="mk-tx-icon w-9 h-9 sm:w-10 sm:h-10 rounded-xl flex items-center justify-center shrink-0 ${visual.tint}"><i class="ph ph-${visual.icon} text-lg" aria-hidden="true"></i></div>
          <div class="min-w-0 flex-1">
            <p class="text-sm font-bold text-slate-800 dark:text-white truncate" title="${escapeHtmlJS(routeText)}">${titleHtml}</p>
            <p class="text-xs text-slate-500 dark:text-slate-400 truncate" title="${meta}">${metaHtml}</p>
          </div>
        </div>
        <div class="mk-tx-side flex flex-col items-end gap-1.5 sm:flex-row sm:items-center sm:gap-2 shrink-0 ml-auto">
          <p class="mk-tx-amount text-slate-700 dark:text-slate-200 font-bold text-xs sm:text-sm tabular-nums whitespace-nowrap">${escapeHtmlJS(transferMoney(x.nominal, x, map))}</p>
        </div>
        ${txMoreButtonHtml(routeText)}
      </div>`;
  }

  // Grup tanggal sticky kartu "Mutasi & Investasi" Histori. Total
  // per hari = rupiah yang dipindah (dompet asal IDR), dihitung satu
  // lintasan lewat transferDayTotals.
  function historiTransferGroupedHtml(rows) {
    const list = Array.isArray(rows) ? rows : [];
    if (!list.length) return '';
    const map = transferWalletMap();
    const lib = riwayatLib();
    const totals = lib ? lib.transferDayTotals(list, map) : new Map();
    let lastDay = '';
    return list.map((x) => {
      const day = String(x.tanggal || '').slice(0, 10);
      let head = '';
      if (day !== lastDay) {
        lastDay = day;
        const label = typeof formatTanggalLokal === 'function' ? formatTanggalLokal(day) : day;
        const total = totals.get(day) || 0;
        const totalText = root.hideNominal ? 'Rp ••••••' : formatRupiah(total).replace(',00', '');
        head = `<div class="mk-histori-day flex items-center justify-between gap-2 px-1 pt-2 pb-1 bg-white/90 dark:bg-slate-900/90 backdrop-blur-sm"><span class="text-xs font-extrabold text-slate-600 dark:text-slate-300">${escapeHtmlJS(label)}</span><span class="text-xs font-bold text-slate-600 dark:text-slate-300 tabular-nums" title="${escapeHtmlJS(t('histori.tf_day_total_hint'))}">${escapeHtmlJS(t('histori.tf_day_total'))}: ${escapeHtmlJS(totalText)}</span></div>`;
      }
      return head + buildTransferRowHtml(x);
    }).join('');
  }

  // ============================================================
  // Gelombang 2 v3.28: LACI AKSI BERSAMA baris transaksi.
  // Satu elemen #mkTxActions (dibuat sekali saat pertama dipakai)
  // dipakai ulang untuk semua baris Dashboard + Histori; tombolnya
  // diisi id baris aktif. Dulu tiap baris membawa 3 tombol aksi
  // sendiri (ribuan elemen di Histori seed berat). Dua tampilan dari
  // elemen yang sama:
  //  - sheet  : HP/sentuh — sheet bawah modal (role=dialog, latar,
  //             fokus terkurung, Esc/latar/seret ke bawah menutup,
  //             fokus kembali ke ⋯).
  //  - inline : desktop — bilah ikon menempel di kanan baris yang
  //             di-hover / dibuka lewat ⋯ (role=toolbar), seperti
  //             aksi hover lama.
  // Aksi memakai rantai data-action "closeTxActions|<aksi>" dengan
  // id baris, jadi dispatcher dan kontrak aksi lama
  // (duplicateTransaction/editTransaction/deleteTransaction) utuh.
  // ============================================================
  const TX_ACTIONS = [
    { action: 'duplicateTransaction', icon: 'ph-copy', key: 'tx.dup_short', cls: 'bg-slate-200/80 dark:bg-slate-700/60 text-slate-700 dark:text-slate-200 hover:bg-slate-300/80 dark:hover:bg-slate-600/60' },
    { action: 'editTransaction', icon: 'ph-pencil', key: 'btn.edit', cls: 'bg-blue-100 dark:bg-blue-500/20 text-blue-700 dark:text-blue-400 hover:bg-blue-200 dark:hover:bg-blue-500/30' },
    { action: 'deleteTransaction', icon: 'ph-trash', key: 'btn.hapus', cls: 'bg-rose-100 dark:bg-rose-500/20 text-rose-700 dark:text-rose-400 hover:bg-rose-200 dark:hover:bg-rose-500/30' }
  ];
  // v3.40: baris transfer (data-tf-id) memakai laci yang SAMA dengan
  // aksi transfer yang sudah ada (ui-wallets.js duplicateTransfer /
  // deleteTransfer) + detail. Aksi transaksi tidak pernah menerima
  // id transfer — API-nya berbeda.
  const TF_ACTIONS = [
    { action: 'openTransferDetail', icon: 'ph-info', key: 'tf.detail', cls: 'bg-slate-200/80 dark:bg-slate-700/60 text-slate-700 dark:text-slate-200 hover:bg-slate-300/80 dark:hover:bg-slate-600/60' },
    { action: 'duplicateTransfer', icon: 'ph-copy', key: 'tx.dup_short', cls: 'bg-blue-100 dark:bg-blue-500/20 text-blue-700 dark:text-blue-400 hover:bg-blue-200 dark:hover:bg-blue-500/30' },
    { action: 'deleteTransfer', icon: 'ph-trash', key: 'btn.hapus', cls: 'bg-rose-100 dark:bg-rose-500/20 text-rose-700 dark:text-rose-400 hover:bg-rose-200 dark:hover:bg-rose-500/30' }
  ];
  const TXA_BTN_BASE = 'mk-txa-btn rounded-xl flex items-center justify-center gap-2 font-bold text-sm ';
  let txSheet = null; // { el, scrim, title, meta, buttons }
  let txSheetState = null; // { id, row, trigger, mode }
  let lastTxPointerType = 'mouse';
  let closeToken = 0;

  function ensureTxSheet() {
    if (txSheet && txSheet.el) return txSheet;
    if (typeof document === 'undefined' || !document.createElement || !document.body) return null;
    const scrim = document.createElement('div');
    scrim.className = 'mk-txa-scrim';
    scrim.hidden = true;
    scrim.addEventListener('click', () => closeTxActions());
    const el = document.createElement('div');
    el.id = 'mkTxActions';
    el.className = 'mk-tx-actions bg-white dark:bg-slate-900 mk-card-surface';
    el.hidden = true;
    renderHtml(el, '<span class="mk-txa-handle" aria-hidden="true"></span>'
      + '<div class="mk-txa-head min-w-0"><p id="mkTxActionsTitle" class="text-sm font-bold text-slate-800 dark:text-white truncate"></p>'
      + '<p id="mkTxActionsMeta" class="text-xs text-slate-500 dark:text-slate-400 truncate tabular-nums"></p></div>'
      + '<div class="mk-txa-btns">' + TX_ACTIONS.map((a) => `<button type="button" data-action="closeTxActions|${a.action}" data-args="[]" class="${TXA_BTN_BASE}${a.cls}"><i class="ph ${a.icon} text-base" aria-hidden="true"></i><span class="mk-txa-label"></span></button>`).join('')
      + '</div>');
    el.addEventListener('keydown', onTxSheetKeydown);
    // Fokus keluar dari bilah inline (Tab melewati baris): tutup.
    el.addEventListener('focusout', (e) => {
      if (!txSheetState || txSheetState.mode !== 'inline') return;
      const next = e.relatedTarget;
      if (next && (el.contains(next) || (txSheetState.row && txSheetState.row.contains(next)))) return;
      closeTxActions({ restoreFocus: false });
    });
    // Seret ke bawah untuk menutup (initSheetDrag, ui-feat-native-ux).
    el.__mkDismiss = () => { closeTxActions(); return true; };
    document.body.appendChild(scrim);
    document.body.appendChild(el);
    txSheet = {
      el,
      scrim,
      title: el.querySelector('#mkTxActionsTitle'),
      meta: el.querySelector('#mkTxActionsMeta'),
      buttons: Array.prototype.slice.call(el.querySelectorAll('.mk-txa-btn')),
      actions: TX_ACTIONS
    };
    return txSheet;
  }

  // Tukar set aksi laci (transaksi <-> transfer): aksi, warna, ikon.
  // Tiga tombol yang sama dipakai ulang, jadi fokus/animasi tetap.
  function applyActionSet(sheet, set) {
    if (sheet.actions === set) return;
    sheet.actions = set;
    sheet.buttons.forEach((btn, i) => {
      const a = set[i];
      if (!a) return;
      btn.setAttribute('data-action', 'closeTxActions|' + a.action);
      btn.className = TXA_BTN_BASE + a.cls;
      const icon = btn.querySelector('i');
      if (icon) icon.className = 'ph ' + a.icon + ' text-base';
    });
  }

  // HP (<640px) atau ketukan sentuh = sheet; mouse/keyboard desktop = inline.
  function txSheetModeFor(pointerType) {
    const phone = typeof root.matchMedia === 'function' && root.matchMedia('(max-width: 639.98px)').matches;
    return phone || pointerType === 'touch' || pointerType === 'pen' ? 'sheet' : 'inline';
  }

  function txById(id) {
    const list = (typeof DB !== 'undefined' && DB && DB.transactions) || [];
    return list.find((x) => String(x.id) === String(id)) || null;
  }

  function fillSheetButtons(sheet, id, subject) {
    const args = JSON.stringify([String(id)]);
    sheet.buttons.forEach((btn, i) => {
      const a = sheet.actions[i];
      if (!a) return;
      const label = t(a.key);
      btn.setAttribute('data-args', args);
      btn.setAttribute('aria-label', label + (subject ? ' ' + subject : ''));
      btn.title = label;
      const span = btn.querySelector('.mk-txa-label');
      if (span) span.textContent = label;
    });
  }

  function fillTxSheet(sheet, tx, id) {
    applyActionSet(sheet, TX_ACTIONS);
    const cat = tx ? String(tx.kategori || '') : '';
    sheet.title.textContent = cat || t('tx.actions_title');
    const date = tx ? (typeof formatTanggalLokal === 'function' ? formatTanggalLokal(tx.tanggal) : String(tx.tanggal || '')) : '';
    const amount = tx ? (typeof formatTxMoney === 'function' ? formatTxMoney(tx) : formatRupiah(tx.nominal).replace(',00', '')) : '';
    sheet.meta.textContent = [date, amount].filter(Boolean).join(' · ');
    fillSheetButtons(sheet, id, cat);
  }

  // Kepala laci transfer = ringkasan detailnya: rute, tanggal,
  // nominal, biaya. Detail penuh (kurs, catatan) lewat tombol Detail.
  function fillTfSheet(sheet, x, id) {
    applyActionSet(sheet, TF_ACTIONS);
    const map = transferWalletMap();
    const route = x ? transferRoute(x, map) : null;
    const routeText = route ? route.from + ' → ' + route.to : '';
    sheet.title.textContent = routeText || t('tx.actions_title');
    const parts = [];
    if (x) {
      parts.push(typeof formatTanggalLokal === 'function' ? formatTanggalLokal(x.tanggal) : String(x.tanggal || ''));
      parts.push(transferMoney(x.nominal, x, map));
      if (Number(x.fee) > 0) parts.push(t('tf.fee_short').replace('{fee}', transferMoney(Number(x.fee), x, map)));
    }
    sheet.meta.textContent = parts.filter(Boolean).join(' · ');
    fillSheetButtons(sheet, id, routeText);
  }

  // Pasang laci untuk satu baris. 'inline' memindah elemen ke dalam
  // baris (absolut kanan), 'sheet' ke body (fixed bawah).
  function openTxActionsFor(row, trigger, mode, focusFirst) {
    const sheet = ensureTxSheet();
    if (!sheet || !row) return false;
    const tfId = row.getAttribute('data-tf-id');
    const id = tfId || row.getAttribute('data-tx-id') || '';
    const sameTarget = Boolean(txSheetState && txSheetState.row === row && txSheetState.mode === mode);
    closeToken += 1; // batalkan animasi tutup yang masih berjalan
    sheet.el.classList.remove('mk-txa-out', 'mk-sheet-out');
    sheet.scrim.classList.remove('mk-txa-out');
    if (txSheetState && !sameTarget) closeTxActions({ restoreFocus: false });
    if (tfId) fillTfSheet(sheet, transferById(tfId), tfId);
    else fillTxSheet(sheet, txById(id), id);
    const el = sheet.el;
    el.setAttribute('data-mode', mode);
    if (mode === 'sheet') {
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-modal', 'true');
      el.setAttribute('aria-labelledby', 'mkTxActionsTitle');
      el.removeAttribute('aria-label');
      if (el.parentNode !== document.body) document.body.appendChild(el);
      sheet.scrim.hidden = false;
    } else {
      el.setAttribute('role', 'toolbar');
      el.removeAttribute('aria-modal');
      el.removeAttribute('aria-labelledby');
      el.setAttribute('aria-label', t('tx.actions_title') + ': ' + sheet.title.textContent);
      if (el.parentNode !== row) row.appendChild(el);
    }
    el.hidden = false;
    row.classList.add('mk-tx-open');
    const more = row.querySelector('.mk-tx-more');
    if (more) more.setAttribute('aria-expanded', 'true');
    // opened = dibuka lewat ⋯ (bukan sekadar hover): ⋯ berikutnya menutup.
    txSheetState = { id, row, trigger: trigger || more, mode, opened: Boolean(focusFirst) };
    if (!sameTarget) {
      // Sheet masuk lewat animasi CSS mkSheetUp (sama dengan sheet
      // dialog); tombol muncul berurutan (revealTray, WAAPI murah).
      if (root.mkMotion && typeof root.mkMotion.revealTray === 'function') {
        root.mkMotion.revealTray(el.querySelector('.mk-txa-btns'));
      }
    }
    if (focusFirst && sheet.buttons[0]) {
      try { sheet.buttons[0].focus({ preventScroll: true }); } catch (_) { sheet.buttons[0].focus(); }
    }
    return true;
  }

  // Tutup laci. Sheet modal mengembalikan fokus ke ⋯ pemicunya
  // (kecuali restoreFocus:false); bilah inline hanya bila diminta.
  function closeTxActions(opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    if (!txSheet || !txSheetState) return false;
    const { row, trigger, mode } = txSheetState;
    const el = txSheet.el;
    txSheetState = null;
    if (row) {
      row.classList.remove('mk-tx-open');
      const more = row.querySelector('.mk-tx-more');
      if (more) more.setAttribute('aria-expanded', 'false');
    }
    const scrim = txSheet.scrim;
    const token = ++closeToken;
    const hide = () => {
      if (token !== closeToken) return; // dibuka lagi sebelum animasi selesai
      scrim.hidden = true;
      scrim.classList.remove('mk-txa-out');
      el.classList.remove('mk-txa-out', 'mk-sheet-out', 'mk-sheet-dragging');
      el.style.removeProperty('transform');
      el.style.removeProperty('transition');
      el.hidden = true;
      el.removeAttribute('data-mode');
    };
    const animate = mode === 'sheet' && !o.instant && typeof root.matchMedia === 'function'
      && !root.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (animate) {
      // Keluar lebih cepat dari masuk (160 ms); seret-tutup melanjutkan
      // dari posisi jari (mk-sheet-out, --mk-sheet-y dari initSheetDrag).
      el.classList.remove('mk-sheet-dragging');
      el.style.removeProperty('transform');
      el.style.removeProperty('transition');
      el.classList.add('mk-txa-out');
      scrim.classList.add('mk-txa-out');
      el.addEventListener('animationend', hide, { once: true });
      setTimeout(hide, 320);
    } else {
      hide();
    }
    const wantFocus = o.restoreFocus === true || (mode === 'sheet' && o.restoreFocus !== false);
    if (wantFocus && trigger && trigger.isConnected && typeof trigger.focus === 'function') {
      try { trigger.focus({ preventScroll: true }); } catch (_) { trigger.focus(); }
    }
    return true;
  }

  // Aksi ⋯: buka laci untuk baris ini, atau tutup bila sudah terbuka.
  function toggleTxActions(btn) {
    const row = btn && btn.closest ? btn.closest('.mk-tx-row') : null;
    if (!row) return false;
    if (txSheetState && txSheetState.row === row && txSheetState.opened) {
      closeTxActions({ restoreFocus: true });
      return false;
    }
    return openTxActionsFor(row, btn, txSheetModeFor(lastTxPointerType), true);
  }

  function onTxSheetKeydown(e) {
    if (!txSheetState) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeTxActions({ restoreFocus: true });
      return;
    }
    if (e.key !== 'Tab' || txSheetState.mode !== 'sheet') return;
    // Fokus terkurung di sheet modal.
    const items = txSheet.buttons;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }

  // Desktop: hover baris memasang bilah aksi inline di baris itu
  // (satu elemen yang berpindah), keluar baris = bilah dilepas.
  function bindTxActionHover() {
    if (typeof document === 'undefined' || !document.addEventListener || root.__mkTxActionHoverBound) return;
    root.__mkTxActionHoverBound = true;
    document.addEventListener('pointerdown', (e) => { lastTxPointerType = e.pointerType || 'mouse'; }, { capture: true, passive: true });
    document.addEventListener('keydown', (e) => {
      lastTxPointerType = 'keyboard';
      if (e.key !== 'Escape' || !txSheetState) return;
      closeTxActions({ restoreFocus: true });
    });
    document.addEventListener('pointerover', (e) => {
      if (e.pointerType !== 'mouse') return;
      const row = e.target && e.target.closest ? e.target.closest('.mk-tx-row') : null;
      if (!row || (txSheetState && (txSheetState.row === row || txSheetState.mode === 'sheet'))) return;
      if (txSheetModeFor('mouse') !== 'inline') return;
      openTxActionsFor(row, null, 'inline', false);
    }, { passive: true });
    document.addEventListener('pointerout', (e) => {
      if (e.pointerType !== 'mouse' || !txSheetState || txSheetState.mode !== 'inline') return;
      const row = txSheetState.row;
      const next = e.relatedTarget;
      if (next && row && row.contains(next)) return;
      if (row && row.contains(document.activeElement)) return; // fokus keyboard di baris: biarkan
      closeTxActions({ restoreFocus: false });
    }, { passive: true });
  }
  bindTxActionHover();

  function showNetWorthInfo() {
    Swal.fire({
      icon: 'info',
      title: t('dash.networth'),
      text: t('dash.networth_tip'),
      confirmButtonText: t('btn.tutup'),
      customClass: { popup: getSwalClass() }
    });
  }

  // overrideText (opsional): pesan kosong khusus pemakaian ulang —
  // dipakai widget "Transaksi Terakhir" (campuran masuk+keluar) supaya
  // tidak memakai kalimat "Belum ada pemasukan/pengeluaran" yang salah
  // satu sisinya; ikon + CTA tetap dari pola yang sama.
  function buildEmptyTxPlaceholder(tipe, overrideText) {
    const isIn = tipe === 'Pemasukan';
    const emptyMsg = overrideText || (isIn ? t('dash.empty_in') : t('dash.empty_out'));
    return `
      <div class="mk-empty-state">
        <i class="ph ph-${isIn ? 'tray-arrow-down' : 'tray-arrow-up'} text-3xl text-slate-300 dark:text-slate-600 mb-2 block" aria-hidden="true"></i>
        <p class="text-xs font-semibold text-slate-500 dark:text-slate-400">${escapeHtmlJS(emptyMsg)}</p>
        <button type="button" ${mkActionAttrs('openForm', [tipe])} class="mt-1 min-h-11 px-4 py-2 rounded-xl bg-brand/10 text-brand dark:text-brand-ink text-xs font-bold hover:bg-brand/20 transition-colors">
          ${escapeHtmlJS(isIn ? t('dash.record_in') : t('dash.record_out'))}
        </button>
      </div>`;
  }

  // FASE A2 (saran 6): WIDGET "TRANSAKSI TERAKHIR" — 5 transaksi
  // terakhir siklus ini, memakai ulang buildDashTxItemHtml + empty
  // state yang sama dengan Histori (tidak ada render baru dari nol).
  // Tanpa load data baru: memakai `txs` yang sudah dihitung
  // renderDashboard. Utang/Piutang dikecualikan seperti di Histori.

  // U29: grup tanggal + total harian untuk Histori (per kolom tipe).
  // Dipakai filterHistoriView (ui-feat-analytics.js) lewat root.
  function historiGroupedHtml(rows, colClass, allRows) {
    // v3.40: total harian dihitung SATU lintasan ke Map (dulu filter
    // seluruh baris per grup tanggal = hari x baris tiap render).
    const dayTotals = new Map();
    (allRows || rows).forEach((x) => {
      const d = String(x.tanggal || '').slice(0, 10);
      if (!dayTotals.has(d)) dayTotals.set(d, 0);
      if (isCountableFlow(x)) dayTotals.set(d, dayTotals.get(d) + (Number(x.nominal) || 0));
    });
    let lastDay = '';
    return rows.map((tx) => {
      const day = String(tx.tanggal || '').slice(0, 10);
      let head = '';
      if (day !== lastDay) {
        lastDay = day;
        const total = dayTotals.get(day) || 0;
        const label = typeof formatTanggalLokal === 'function' ? formatTanggalLokal(day) : day;
        const totalText = root.hideNominal ? 'Rp ••••••' : formatRupiah(total).replace(',00', '');
        head = `<div class="mk-histori-day flex items-center justify-between gap-2 px-1 pt-2 pb-1 bg-white/90 dark:bg-slate-900/90 backdrop-blur-sm"><span class="text-xs font-extrabold text-slate-600 dark:text-slate-300">${escapeHtmlJS(label)}</span><span class="text-xs font-bold ${colClass} tabular-nums" title="${escapeHtmlJS(t('histori.day_total_hint'))}">${escapeHtmlJS(t('histori.day_total'))}: ${escapeHtmlJS(totalText)}</span></div>`;
      }
      return head + buildDashTxItemHtml(tx, colClass);
    }).join('');
  }


  // Fitur antrean 4 (16 Des): Rangkuman Minggu dari data yang ada —
  // 7 hari terakhir vs 7 hari sebelumnya, kategori bocor = kenaikan
  // terbesar. Non-flow (utang/piutang/penyesuaian) dikecualikan.
  function computeWeeklySummary(txs, todayStr) {
    const dayMs = 86400000;
    const t0 = Date.parse(todayStr + 'T00:00:00Z');
    const inWin = (tx, from, to) => {
      const d = Date.parse(String(tx.tanggal || '').slice(0, 10) + 'T00:00:00Z');
      return Number.isFinite(d) && d >= from && d <= to;
    };
    const curFrom = t0 - 6 * dayMs, prevFrom = t0 - 13 * dayMs, prevTo = t0 - 7 * dayMs;
    const agg = (from, to) => {
      const byCat = {}; let out = 0, inn = 0;
      (txs || []).forEach((tx) => {
        if (!inWin(tx, from, to)) return;
        if (!isCountableFlow(tx)) return;
        const n = Number(tx.nominal) || 0;
        if (tx.tipe === 'Pemasukan') inn += n;
        else { out += n; byCat[tx.kategori] = (byCat[tx.kategori] || 0) + n; }
      });
      return { byCat, out, inn };
    };
    const cur = agg(curFrom, t0), prev = agg(prevFrom, prevTo);
    const cats = Object.entries(cur.byCat).sort((a, b) => b[1] - a[1]);
    let leak = null;
    cats.forEach(([cat, amt]) => {
      const delta = amt - (prev.byCat[cat] || 0);
      if (!leak || delta > leak.delta) leak = { cat, amt, delta };
    });
    return { out: cur.out, inn: cur.inn, prevOut: prev.out, top: cats.slice(0, 3), leak };
  }
  function renderWeeklySummary() {
    const box = document.getElementById('weeklySummary');
    if (!box) return;
    const today = typeof localToday === 'function' ? localToday() : (() => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); })();
    const w = computeWeeklySummary(DB.transactions || [], today);
    const money = (n) => root.hideNominal ? 'Rp ••••••' : formatRupiah(n).replace(',00', '');
    const topHtml = w.top.length
      ? w.top.map(([cat, amt]) => `<li class="flex justify-between gap-2 py-1"><span class="break-words">${escapeHtmlJS(cat)}</span><b class="tabular-nums shrink-0">${escapeHtmlJS(money(amt))}</b></li>`).join('')
      : '<li class="py-1 text-slate-500 dark:text-slate-400">Belum ada pengeluaran 7 hari terakhir.</li>';
    const leakHtml = w.leak && w.leak.delta > 0
      ? `<p class="mt-2 text-xs font-semibold text-amber-700 dark:text-amber-300">Kategori bocor minggu ini: ${escapeHtmlJS(w.leak.cat)} naik ${escapeHtmlJS(money(w.leak.delta))} dibanding minggu lalu.</p>`
      : '<p class="mt-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300">Tidak ada kategori yang naik dibanding minggu lalu. Bagus!</p>';
    renderHtml(box, `<div class="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-4">
      <h3 class="text-sm font-extrabold text-slate-800 dark:text-white">Rangkuman Minggu — uang ke mana?</h3>
      <p class="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">7 hari terakhir (Rp, tanpa penyesuaian/valas): keluar <b>${escapeHtmlJS(money(w.out))}</b> · masuk <b>${escapeHtmlJS(money(w.inn))}</b> · minggu lalu keluar ${escapeHtmlJS(money(w.prevOut))}</p>
      <ul class="mt-2 text-sm text-slate-700 dark:text-slate-200">${topHtml}</ul>${leakHtml}</div>`);
  }

  // v3.40: transfer siklus ini (terbaru dulu) untuk log Transaksi
  // Terakhir — ter-cache per versi data + periode lewat mkAgg.
  function periodTransfersDesc(period) {
    const compute = () => {
      const lib = riwayatLib();
      const rows = ((typeof DB !== 'undefined' && DB && DB.transfers) || [])
        .filter((x) => x && isInPeriod(x.tanggal, period));
      return lib ? lib.sortTransfersDesc(rows) : rows;
    };
    return root.mkAgg
      ? root.mkAgg.get('tfPeriod|' + period + '|' + (Number(DB.payrollDay) || 1), compute)
      : compute();
  }

  function renderRecentTransactions(txs) {
    const recentEl = document.getElementById('dashRecentList');
    if (!recentEl) return;
    const lib = riwayatLib();
    const txRows = (txs || []).filter((tx) => !isDebtRow(tx));
    const tfRows = lib ? periodTransfersDesc(DB.currentPeriod) : [];
    const entries = lib
      ? lib.mergeLogEntries(txRows, tfRows, 5)
      : txRows.slice(0, 5).map((item) => ({ type: 'tx', item }));
    renderHtml(recentEl, entries.map((e) => (e.type === 'tf' ? buildTransferRowHtml(e.item) : buildDashTxItemHtml(e.item,
      e.item.tipe === 'Pemasukan' ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'))).join('') ||
      buildEmptyTxPlaceholder('Pengeluaran', t('dash.recent_empty')));
    if (root.mkReceipt) root.mkReceipt.hydrateThumbs(recentEl);
    if (root.mkMotion) root.mkMotion.staggerIn(recentEl);
  }

  // FASE A2 (saran 8): STRIP RINGKAS BUDGET — satu baris di bawah
  // strip Runway; status + warna SAMA dengan Budgeting (dari
  // computeBudgetStripInfo, web/ui-budget.js). Ketuk strip membuka
  // layar Budgeting. Bila tidak ada budget bulan ini, strip
  // disembunyikan (tidak tampil "0%").
  function renderBudgetStrip() {
    const strip = document.getElementById('budgetStrip');
    if (!strip) return;
    if (typeof computeBudgetStripInfo !== 'function') {
      strip.classList.add('hide');
      strip.textContent = '';
      return;
    }
    const info = computeBudgetStripInfo(DB.currentPeriod);
    if (!info || !info.hasBudget) {
      strip.classList.add('hide');
      strip.textContent = '';
      return;
    }
    const pctText = info.pct.toFixed(0) + '%';
    // P4: persen utama = terpakai s.d. sekarang; proyeksi akhir
    // siklus (definisi sama kartu Budgeting) tampil berlabel di
    // baris status, dan status keseluruhan sudah memperhitungkan
    // proyeksi — strip tidak lagi bilang aman saat proyeksi over.
    const projectedText = (typeof info.projectedPct === 'number' && Number.isFinite(info.projectedPct))
      ? t('dash.budget_projected') + ' ' + info.projectedPct.toFixed(0) + '%'
      : '';
    let detail;
    if (info.overCount > 0) detail = info.overCount + ' ' + t('dash.budget_over');
    else if (info.nearCount > 0) detail = info.nearCount + ' ' + t('dash.budget_near');
    else if (projectedText) detail = projectedText;
    else detail = t('dash.budget_safe');
    const mainText = info.status === 'safe'
      ? t('dash.budget_safe') + ' · ' + pctText + ' ' + t('dash.budget_used')
      : 'Budget: ' + pctText + ' ' + t('dash.budget_used') + ' · ' + detail;
    const statusLine = projectedText && detail !== projectedText
      ? info.statusText + ' · ' + projectedText
      : info.statusText;
    // Pembaca layar mendengar isi yang sama dengan yang terlihat:
    // status + proyeksi akhir siklus ikut di aria-label, bukan
    // hanya persen terpakai di baris utama.
    const ariaText = mainText + ' · ' + statusLine;
    strip.classList.remove('hide');
    renderHtml(strip, `
      <button type="button" ${mkActionAttrs('switchView', ['budgeting'])} title="${escapeHtmlJS(ariaText)}" aria-label="${escapeHtmlJS(ariaText)} — ${escapeHtmlJS(t('nav.budgeting'))}" class="w-full text-left rounded-2xl sm:rounded-3xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3.5 mk-card-surface hover:border-brand/40 transition-colors">
        <span class="flex items-center justify-between gap-3">
          <span class="flex items-center gap-2.5 min-w-0 flex-1">
            <span class="w-9 h-9 rounded-xl bg-brand/10 text-brand dark:text-brand-ink flex items-center justify-center shrink-0">
              <i class="ph ph-piggy-bank text-lg" aria-hidden="true"></i>
            </span>
            <span class="min-w-0 flex-1">
              <span class="block text-xs font-extrabold text-slate-800 dark:text-white truncate" title="${escapeHtmlJS(mainText)}">${escapeHtmlJS(mainText)}</span>
              <span class="block text-xs font-bold ${info.statusTextClass} truncate" title="${escapeHtmlJS(statusLine)}">${escapeHtmlJS(statusLine)}</span>
            </span>
          </span>
          <i class="ph ph-arrow-right text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true"></i>
        </span>
        <span class="mt-2.5 block h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden" role="progressbar" aria-label="${escapeHtmlJS(mainText)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.min(info.pct, 100).toFixed(0)}" style="--mc-used: ${Math.min(info.pct, 100).toFixed(1)}">
          <span class="mk-fill-bar block h-full w-full rounded-full ${info.progressClass}" data-fraction="${(Math.min(info.pct, 100) / 100).toFixed(3)}" style="--mk-fill: ${(Math.min(info.pct, 100) / 100).toFixed(3)}"></span>
        </span>
      </button>`);
  }

  // ============================================================
  // SPRINT 1 UX (v3.20.34) FASE 1 — nominal panjang, delta vs siklus
  // lalu, Money Insights, batas Histori.
  // ============================================================

  // Nominal panjang (B1): teks penuh "Rp999.999.999.999" (18 karakter)
  // tidak muat di hero 360px maupun sel strip — tampilkan bentuk
  // singkat (Rp999,9M) + title nilai penuh sebagai jalan keluar.
  // Ambang: bentuk penuh > 14 karakter. Saat nominal disembunyikan
  // (hideNominal), formatRupiah sudah mengembalikan masker — jangan
  // dipendekkan lagi.
  function moneyDisplay(n, sign) {
    const full = (sign || '') + formatRupiah(n);
    if (typeof root.hideNominal !== 'undefined' && root.hideNominal) return { text: full, title: full };
    if (full.length > 14 && typeof formatShortIDR === 'function') {
      // Langkah 9: formatShortIDR memakai nilai absolut — tanda
      // minus nominal negatif harus ditambahkan eksplisit, jangan
      // sampai saldo negatif tampil positif dalam bentuk singkat.
      const short = (sign || (Number(n) < 0 ? '-' : '')) + 'Rp' + formatShortIDR(n);
      return { text: short, title: full };
    }
    return { text: full, title: full };
  }

  // Tambal lemot langkah 3: total investasi di view Aset dulu hanya
  // ditulis renderDashboard; panel malas Aset memanggil ini supaya
  // angkanya mutakhir tanpa menggambar seluruh dashboard.
  function renderAssetsTotalInvestasi() {
    const el = document.getElementById('assets-total-investasi');
    if (!el) return;
    const total = (DB.assets || []).reduce((a, b) => a + Number(b.value || 0), 0);
    const d = moneyDisplay(total);
    el.innerText = d.text;
    el.title = d.title;
  }

  let heroNominalExpanded = false;
  let lastNetWorth = 0;
  let prevNetWorth = null;
  function applyHeroNominal() {
    const el = document.getElementById('dash-total-aset');
    if (!el) return;
    observeHeroFit();
    if (typeof root.hideNominal !== 'undefined' && root.hideNominal) {
      el.classList.remove('mk-hero-value-long');
      el.innerText = formatRupiah(lastNetWorth);
      el.dataset.mkFinal = el.innerText;
      el.title = formatRupiah(lastNetWorth);
      el.setAttribute('aria-label', t('dash.networth'));
      prevNetWorth = lastNetWorth;
      fitHeroValue(el);
      return;
    }
    const full = formatRupiah(lastNetWorth);
    const showFull = heroNominalExpanded || full.length <= 14;
    const text = showFull ? full : (lastNetWorth < 0 ? '-' : '') + 'Rp' + formatShortIDR(lastNetWorth);
    // Langkah 9: nominal penuh yang panjang (diperluas via ketuk)
    // tidak boleh terpotong nowrap/overflow-hidden — kelas long
    // mengecilkan huruf + mengizinkan wrap (src/styles.html).
    el.classList.toggle('mk-hero-value-long', text.length > 16);
    el.title = full;
    el.setAttribute('aria-label', t('dash.networth') + ': ' + full + ' — ' + t(showFull ? 'dash.hero_collapse' : 'dash.hero_expand'));
    // Audit+rombak 7 Des 2026: count-up HANYA bila nilai berubah
    // (boot pertama dari 0, ganti periode, simpan transaksi, harga
    // aset bergerak) — render ulang biasa tidak memutar angka.
    // aria-label/title sudah nilai akhir sejak awal; teks berputar
    // hanya visual. Reduced-motion/tanpa rAF = teks final langsung.
    const from = prevNetWorth === null ? 0 : prevNetWorth;
    prevNetWorth = lastNetWorth;
    const willCount = !!(root.mkMotion && root.__mkMotionPure
      && root.__mkMotionPure.shouldCountMoney(from, lastNetWorth, {
        hidden: false, fullTextLength: full.length, expanded: heroNominalExpanded
      }));
    // Audit tampilan 27 Des 2026: di tablet 768px nominal 48px
    // (3rem) terpotong diam-diam ("Rp 110.039.3") karena berbagi
    // baris dengan tombol mata + Pemasukan/Pengeluaran. Teks FINAL
    // dipasang dulu lalu diukur; bila lebih lebar dari ruangnya,
    // huruf dikecilkan secukupnya. Count-up sesudahnya hanya visual.
    el.innerText = willCount ? full : text;
    el.dataset.mkFinal = el.innerText;
    fitHeroValue(el);
    const canCount = willCount
      && root.mkMotion.countMoney(el, from, lastNetWorth, (v) => formatRupiah(Math.round(v)));
    if (!canCount) el.innerText = text;
  }

  // Kecilkan nominal hero sampai muat di ruangnya (tanpa wrap, tanpa
  // terpotong). Mode panjang (.mk-hero-value-long) sudah wrap sendiri.
  // Batas bawah 18px; dipanggil ulang saat lebar kartu berubah.
  const HERO_FIT_MIN_PX = 18;
  function fitHeroValue(el) {
    if (!el || !el.style || typeof root.getComputedStyle !== 'function') return;
    el.style.fontSize = '';
    if (el.classList.contains('mk-hero-value-long') || !el.clientWidth) return;
    const over = el.scrollWidth - el.clientWidth;
    if (over <= 0) return;
    const current = parseFloat(root.getComputedStyle(el).fontSize) || 0;
    if (!current) return;
    const fitted = Math.max(HERO_FIT_MIN_PX, Math.floor(current * (el.clientWidth / el.scrollWidth) * 0.98));
    el.style.fontSize = fitted + 'px';
  }
  // Induk nominal ikut menyusut mengikuti isinya (flex), jadi yang
  // diamati lebar jendela, bukan elemen di sekitarnya.
  let heroFitBound = false;
  function observeHeroFit() {
    if (heroFitBound || typeof root.addEventListener !== 'function') return;
    heroFitBound = true;
    let lastWidth = root.innerWidth || 0;
    let frame = 0;
    root.addEventListener('resize', () => {
      if (frame || typeof root.requestAnimationFrame !== 'function') return;
      frame = root.requestAnimationFrame(() => {
        frame = 0;
        const w = root.innerWidth || 0;
        if (w === lastWidth) return;
        lastWidth = w;
        const el = document.getElementById('dash-total-aset');
        if (!el) return;
        const saved = el.innerText;
        const finalText = el.dataset.mkFinal || saved;
        // Ukur dengan teks final walau count-up sedang berjalan.
        if (finalText && saved !== finalText) el.innerText = finalText;
        fitHeroValue(el);
        if (el.innerText !== saved) el.innerText = saved;
      });
    }, { passive: true });
  }

  // Audit+rombak 7 Des 2026: pita siklus gajian di hero.
  function renderCycleRibbon() {
    const fill = document.getElementById('dashCycleFill');
    const bar = document.getElementById('dashCycleBar');
    const label = document.getElementById('dashCycleLabel');
    if (!fill || !bar || !label || !root.__mkMotionPure) return;
    let range = null;
    try { range = getPeriodRange(DB.currentPeriod, DB.payrollDay); } catch (_) { /* abaikan */ }
    if (!range) return;
    const prog = root.__mkMotionPure.cycleProgress(range.start, range.end, localToday());
    if (!prog) return;
    bar.setAttribute('aria-valuenow', String(Math.round(prog.fraction * 100)));
    if (prog.state === 'before') label.innerText = t('dash.cycle_before');
    else if (prog.state === 'after') label.innerText = t('dash.cycle_after');
    else if (prog.remaining === 0) {
      label.innerText = t('dash.cycle_last_day').replace('{day}', String(prog.day)).replace('{total}', String(prog.total));
    } else {
      label.innerText = t('dash.cycle_day')
        .replace('{day}', String(prog.day))
        .replace('{total}', String(prog.total))
        .replace('{remaining}', String(prog.remaining));
    }
    if (root.mkMotion) root.mkMotion.cycleRibbon(fill, prog.fraction);
    else fill.style.transform = 'scaleX(' + prog.fraction + ')';
  }

  function toggleHeroNominal() {
    heroNominalExpanded = !heroNominalExpanded;
    applyHeroNominal();
  }

  // Delta vs siklus lalu (Z1/Z3): persen perubahan pemasukan dan
  // pengeluaran dibanding siklus gajian sebelumnya. Tanpa data siklus
  // lalu (prev == 0) tidak ada delta — jangan tampilkan angka palsu.
  function prevCycleDelta(current, prev, kind) {
    if (!(prev > 0) || !(current >= 0)) return null;
    const pct = Math.round(((current - prev) / prev) * 100);
    if (pct === 0) return '0% ' + t('dash.vs_prev_cycle');
    const arrow = pct > 0 ? '▲' : '▼';
    // U8: makna, bukan panah saja — pengeluaran naik = lebih boros.
    const meaning = kind === 'out' ? (pct > 0 ? 'lebih boros' : 'lebih hemat')
      : kind === 'in' ? (pct > 0 ? 'pemasukan naik' : 'pemasukan turun') : '';
    return arrow + ' ' + Math.abs(pct) + '% ' + meaning + ' ' + t('dash.vs_prev_cycle');
  }

  // Batas Histori: daftar siklus di Histori dirender seluruhnya
  // (tanpa .slice) sejak dulu — akun aktif bisa ratusan baris DOM.
  // Batasi render awal ke 50/baris + tombol "Tampilkan semua".
  // Flag direset tiap ganti periode.
  const HISTORI_LIMIT = 50;
  let historiLastPeriod = null;
  function historiLimitFor(period) {
    if (historiLastPeriod !== period) {
      historiLastPeriod = period;
      root.__mkHistoriShowAll = false;
    }
    return root.__mkHistoriShowAll ? Infinity : HISTORI_LIMIT;
  }
  function showAllHistori() {
    root.__mkHistoriShowAll = true;
    if (root.mkMotion) root.mkMotion.armUserMotion();
    if (typeof root.filterHistoriView === 'function') {
      try { root.filterHistoriView(); } catch (_) { /* abaikan */ }
    }
  }
  function historiShowAllButtonHtml(total) {
    return `<button type="button" ${mkActionAttrs('showAllHistori', [])} class="w-full min-h-11 mt-1 px-3.5 py-2 rounded-2xl bg-brand/10 text-brand dark:text-brand-ink text-xs font-bold hover:bg-brand/20 transition-colors">${escapeHtmlJS(t('dash.show_all').replace('{n}', String(total)))}</button>`;
  }

  // MONEY INSIGHTS (Z4): maks 2–3 kalimat statistik berbasis data
  // siklus ini — sumber + periode jelas, bisa ditutup per insight,
  // TIDAK ADA bila data belum cukup (butuh siklus lalu / pengeluaran /
  // budget). BUKAN rekomendasi AI dan tanpa kalimat menghakimi.
  const INSIGHTS_DISMISSED_KEY = 'mk_insights_dismissed_v1';
  let lastInsightsArgs = null;
  function readDismissedInsights() {
    try {
      const raw = JSON.parse(localStorage.getItem(INSIGHTS_DISMISSED_KEY) || 'null');
      if (raw && raw.period === DB.currentPeriod && Array.isArray(raw.ids)) return raw.ids;
    } catch (_) { /* abaikan */ }
    return [];
  }
  function dismissInsight(id) {
    try {
      const ids = readDismissedInsights();
      if (!ids.includes(id)) ids.push(id);
      localStorage.setItem(INSIGHTS_DISMISSED_KEY, JSON.stringify({ period: DB.currentPeriod, ids }));
    } catch (_) { /* abaikan */ }
    renderMoneyInsights();
  }

  function computeMoneyInsights(monthIn, monthOut, prevIn, prevOut, totals) {
    const out = [];
    // 1) Perubahan pengeluaran vs siklus lalu (butuh prevOut > 0).
    if (prevOut > 0) {
      const pct = Math.round(((monthOut - prevOut) / prevOut) * 100);
      if (Math.abs(pct) >= 5) {
        out.push({
          id: 'spending-delta',
          icon: pct > 0 ? 'trend-up' : 'trend-down',
          tone: pct > 0 ? 'warn' : 'ok',
          text: t(pct > 0 ? 'insight.spending_up' : 'insight.spending_down').replace('{pct}', String(Math.abs(pct)))
        });
      }
    }
    // 2) Perubahan pemasukan vs siklus lalu.
    if (out.length < 3 && prevIn > 0) {
      const pct = Math.round(((monthIn - prevIn) / prevIn) * 100);
      if (Math.abs(pct) >= 5) {
        out.push({
          id: 'income-delta',
          icon: pct > 0 ? 'trend-up' : 'trend-down',
          tone: pct > 0 ? 'ok' : 'warn',
          text: t(pct > 0 ? 'insight.income_up' : 'insight.income_down').replace('{pct}', String(Math.abs(pct)))
        });
      }
    }
    // 3) Kategori terbesar memakan >= 40% pengeluaran siklus ini.
    if (out.length < 3 && monthOut > 0) {
      const byCat = {};
      (DB.transactions || []).forEach((tx) => {
        if (tx.tipe !== 'Pengeluaran') return;
        if (!isCountableFlow(tx)) return;
        if (!isInPeriod(tx.tanggal, DB.currentPeriod)) return;
        byCat[tx.kategori] = (byCat[tx.kategori] || 0) + (Number(tx.nominal) || 0);
      });
      const top = Object.entries(byCat).sort((a, b) => b[1] - a[1])[0];
      if (top) {
        const pct = Math.round((top[1] / monthOut) * 100);
        if (pct >= 40) {
          out.push({
            id: 'top-category',
            icon: 'chart-pie-slice',
            tone: 'info',
            text: t('insight.top_category').replace('{cat}', top[0]).replace('{pct}', String(pct))
          });
        }
      }
    }
    // 4) Budget mendekati/lewat batas (butuh budget bulan ini).
    if (out.length < 3 && typeof computeBudgetStripInfo === 'function') {
      try {
        const info = computeBudgetStripInfo(DB.currentPeriod);
        if (info && info.hasBudget && (info.overCount > 0 || info.nearCount > 0)) {
          const n = (info.overCount || 0) + (info.nearCount || 0);
          out.push({
            id: 'budget-near',
            icon: 'piggy-bank',
            tone: info.overCount > 0 ? 'warn' : 'info',
            text: t('insight.budget_near').replace('{n}', String(n))
          });
        }
      } catch (_) { /* abaikan */ }
    }
    // 5) Runway kas menipis (butuh laju belanja + hari berjalan >= 3).
    if (out.length < 3 && monthOut > 0 && typeof getPeriodRange === 'function') {
      try {
        const range = getPeriodRange(DB.currentPeriod, DB.payrollDay);
        const start = new Date(range.start + 'T00:00:00');
        const today = new Date(localToday() + 'T00:00:00');
        const daysElapsed = Math.max(1, Math.round((today - start) / 86400000) + 1);
        if (daysElapsed >= 3) {
          const dailyOut = monthOut / daysElapsed;
          const daysLeft = dailyOut > 0 ? Math.floor((totals.saldoKas || 0) / dailyOut) : Infinity;
          if (Number.isFinite(daysLeft) && daysLeft >= 0 && daysLeft <= 14) {
            out.push({
              id: 'runway-low',
              icon: 'wallet',
              tone: 'warn',
              text: t('insight.runway_low').replace('{n}', String(daysLeft))
            });
          }
        }
      } catch (_) { /* abaikan */ }
    }
    return out.slice(0, 3);
  }

  function renderMoneyInsights(monthIn, monthOut, prevIn, prevOut, totals) {
    if (arguments.length === 0) {
      if (!lastInsightsArgs) return;
      [monthIn, monthOut, prevIn, prevOut, totals] = lastInsightsArgs;
    } else if (arguments.length >= 5 || totals !== undefined) {
      lastInsightsArgs = [monthIn, monthOut, prevIn, prevOut, totals];
    }
    const box = document.getElementById('moneyInsights');
    if (!box) return;
    const dismissed = readDismissedInsights();
    const items = computeMoneyInsights(monthIn, monthOut, prevIn, prevOut, totals)
      .filter((it) => !dismissed.includes(it.id));
    if (!items.length) {
      box.classList.add('hide');
      box.textContent = '';
      return;
    }
    const toneCls = { warn: 'text-amber-700 dark:text-amber-400', ok: 'text-emerald-700 dark:text-emerald-400', info: 'text-brand dark:text-brand-ink' };
    const toneBg = { warn: 'bg-amber-50 dark:bg-amber-500/10', ok: 'bg-emerald-50 dark:bg-emerald-500/10', info: 'bg-brand/5 dark:bg-brand/10' };
    box.classList.remove('hide');
    renderHtml(box, `
      <div class="bg-white dark:bg-slate-900 rounded-2xl sm:rounded-3xl border border-slate-200/80 dark:border-slate-800 mk-card-surface p-4 sm:p-5">
        <div class="flex items-center gap-2.5">
          <span class="w-8 h-8 rounded-xl bg-brand/10 text-brand dark:text-brand-ink flex items-center justify-center shrink-0">
            <i class="ph ph-lightbulb text-lg" aria-hidden="true"></i>
          </span>
          <h3 class="text-sm sm:text-base font-bold text-slate-800 dark:text-white leading-tight truncate"><span class="mk-tt-lead" data-i18n="insight.title_lead">Money</span> <span class="mk-tt-rest" data-i18n="insight.title_rest">Insights</span></h3>
          <span class="text-xs font-semibold text-slate-500 dark:text-slate-400 truncate">${escapeHtmlJS(t('insight.source'))}</span>
        </div>
        <ul class="mt-3 space-y-2">
          ${items.map((it) => `
          <li class="flex items-start gap-2.5 rounded-2xl ${toneBg[it.tone]} px-3 py-2.5">
            <i class="ph ph-${it.icon} text-lg ${toneCls[it.tone]} shrink-0 mt-0.5" aria-hidden="true"></i>
            <span class="flex-1 min-w-0 text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-200 leading-snug">${escapeHtmlJS(it.text)}</span>
            <button type="button" ${mkActionAttrs('dismissInsight', [it.id])} aria-label="${escapeHtmlJS(t('insight.dismiss'))}" title="${escapeHtmlJS(t('insight.dismiss'))}" class="w-11 h-11 -my-2 -mr-2 rounded-full text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-300 flex items-center justify-center shrink-0 transition-colors">
              <i class="ph ph-x text-base" aria-hidden="true"></i>
            </button>
          </li>`).join('')}
        </ul>
      </div>`);
  }

  // G5: panel saldo valas terpisah di hero. Kekayaan bersih di
  // atas tetap IDR; estimasi konversi hanya muncul bila kurs
  // manual pengguna ada, selalu berlabel sumber+tanggal kurs.
  function renderCurrencyPanel() {
    const panel = document.getElementById('dashCurrencyPanel');
    if (!panel) return;
    const core = root.FinanceAnalysisCore;
    if (!core || typeof core.walletTotalsByCurrency !== 'function' ||
        typeof walletBalances !== 'function') { panel.classList.add('hide'); return; }
    const totals = core.walletTotalsByCurrency(DB.wallets || [], walletBalances());
    const foreign = totals.filter((r) => r.currency !== 'IDR');
    if (!foreign.length) { panel.classList.add('hide'); panel.textContent = ''; return; }
    const conv = core.convertTotalsToIdr(totals, DB.currencyRates || {});
    const fmt = (n, c) => (typeof formatMoney === 'function' ? formatMoney(n, c) : formatRupiah(n));
    const rows = foreign.map((r) => {
      const c = conv.converted.find((x) => x.currency === r.currency);
      const convText = c
        ? '≈ ' + formatRupiah(c.idr) + ' · ' + t('currency.rate_label')
            .replace('{cur}', r.currency)
            .replace('{rate}', formatRupiah(c.rate).replace(',00', ''))
            .replace('{date}', c.updatedAt || '-')
        : t('currency.no_rate').replace('{cur}', r.currency);
      return `<div class="flex items-center justify-between gap-3 py-1.5">
        <span class="text-xs font-bold text-white">${escapeHtmlJS(r.currency)}</span>
        <span class="text-right min-w-0">
          <span class="block text-sm font-extrabold text-white tabular-nums mk-privacy-target">${escapeHtmlJS(fmt(r.total, r.currency))}</span>
          <span class="block text-xs font-semibold text-white tabular-nums">${escapeHtmlJS(convText)}</span>
        </span>
      </div>`;
    }).join('');
    const estimate = conv.converted.length
      ? `<p class="mt-2 pt-2 border-t border-white/15 text-xs font-semibold text-white tabular-nums">${escapeHtmlJS(t('currency.estimate_total'))}: ≈ ${escapeHtmlJS(formatRupiah(conv.convertedIdr))}${conv.missing.length ? ' · ' + escapeHtmlJS(t('currency.estimate_partial').replace('{cur}', conv.missing.join(', '))) : ''}</p>`
      : '';
    panel.classList.remove('hide');
    renderHtml(panel, `<div class="bg-white/10 rounded-2xl px-4 py-3">
      <div class="flex items-center justify-between gap-3">
        <p class="text-xs font-bold text-white">${escapeHtmlJS(t('currency.panel_title'))}</p>
        <button type="button" data-action="openCurrencyRatesModal" class="min-h-11 px-3 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-bold shrink-0">${escapeHtmlJS(t('currency.edit_rates'))}</button>
      </div>
      ${rows}${estimate}
      <p class="mt-1 text-xs font-semibold text-white">${escapeHtmlJS(t('currency.panel_note'))}</p>
    </div>`);
  }

  // v3.40: "Ditabung & diinvestasikan" siklus ini — sel strip hero
  // TERPISAH dari Total Pengeluaran (angka pengeluaran tidak diubah).
  // Aturan + anti-hitung-ganda di web/riwayat-log.js
  // (computeSavingsSummary); sel disembunyikan bila nol.
  function computeSavedSummary(period) {
    const lib = riwayatLib();
    if (!lib) return null;
    const compute = () => lib.computeSavingsSummary({
      transactions: DB.transactions || [],
      transfers: DB.transfers || [],
      wallets: DB.wallets || [],
      inPeriod: (tanggal) => isInPeriod(tanggal, period)
    });
    return root.mkAgg
      ? root.mkAgg.get('saved|' + period + '|' + (Number(DB.payrollDay) || 1), compute)
      : compute();
  }
  function renderSavedSummary(period, setMoney) {
    const cell = document.getElementById('dashSavedCell');
    if (!cell) return;
    const s = computeSavedSummary(period);
    const show = Boolean(s && s.total > 0);
    cell.classList.toggle('hide', !show);
    if (!show) return;
    setMoney('dash-saved-total', s.total);
    const note = document.getElementById('dash-saved-note');
    if (note) {
      const fmt = (n) => formatRupiah(n).replace(',00', '');
      note.textContent = t('saved.note').replace('{tf}', fmt(s.transferTotal)).replace('{cat}', fmt(s.categoryTotal));
    }
  }

  // Tambal lag 2: daftar transaksi periode + total masuk/keluar
  // siklus ini & lalu = satu agregat ter-cache per versi data +
  // periode (dulu: map+filter+sort seluruh riwayat + pindai
  // periode lalu di SETIAP renderDashboard, termasuk render
  // langsung "tampilkan semua" tanpa perubahan data).
  function computeDashboardPeriod(period) {
    const txs = DB.transactions
      .map((tx, i) => ({ ...tx, _idx: i }))
      .filter((tx) => isInPeriod(tx.tanggal, period))
      .sort((a, b) => String(b.tanggal).localeCompare(String(a.tanggal)) || (b._idx - a._idx));
    let monthIn = 0;
    let monthOut = 0;
    txs.forEach((tx) => {
      // S3/G5: hero hanya arus IDR; utang/piutang/penyesuaian/valas
      // tidak dicampur (valas tampil di panel mata uang terpisah).
      if (!isCountableFlow(tx)) return;
      if (tx.tipe === 'Pemasukan') monthIn += tx.nominal;
      else monthOut += tx.nominal;
    });
    // Sprint 1 UX Fase 1 — perbandingan vs siklus gajian lalu (bukan
    // "bulan lalu" kalender): periode = siklus gajian (keputusan Liandi).
    let prevIn = 0;
    let prevOut = 0;
    try {
      const prevPeriod = FinanceAnalysis.shiftPeriod(period, -1);
      (DB.transactions || []).forEach((tx) => {
        if (!isInPeriod(tx.tanggal, prevPeriod)) return;
        if (!isCountableFlow(tx)) return;
        if (tx.tipe === 'Pemasukan') prevIn += tx.nominal;
        else prevOut += tx.nominal;
      });
    } catch (_) { /* tanpa data lalu: delta disembunyikan */ }
    return { txs, monthIn, monthOut, prevIn, prevOut };
  }

  // The Telegram WebView uses the regular signed-in dashboard and its PIN gate.
  // Launch parameters only select a layout. No Telegram identity or credentials are read.
  function renderMiniPanel() {
    if (!root.location || !root.location.search || new URLSearchParams(root.location.search).get('mkView') !== 'dashboard') return;
    const panel = document.getElementById('mkMini');
    if (!panel || !root.isDataReady) return;
    const en = document.documentElement.lang === 'en';
    const hidden = root.hideNominal;
    const rows = DB.transactions || [];
    const format = n => hidden ? '••••••' : formatRupiah(n).replace(',00', '');
    const end = Date.parse(localToday() + 'T00:00:00Z');
    const days = Array.from({length:7}, (_,i) => {
      const date = new Date(end - (6-i)*86400000);
      return { key:date.toISOString().slice(0,10), label:date.toLocaleDateString(en?'en-GB':'id-ID',{weekday:'short',timeZone:'UTC'}), income:0, expense:0 };
    });
    const byDay = new Map(days.map(d=>[d.key,d]));
    if (!hidden) rows.forEach(tx=>{
      const day = byDay.get(String(tx.tanggal).slice(0,10));
      if (day && isCountableFlow(tx)) day[tx.tipe==='Pemasukan'?'income':'expense'] += Number(tx.nominal)||0;
    });
    const max = Math.max(1,...days.flatMap(d=>[d.income,d.expense]));
    const net = days.reduce((sum,d)=>sum+d.income-d.expense,0);
    panel.hidden = false;
    panel.classList.add('mk-privacy-target');
    const dashboard = document.getElementById('view-dashboard');
    dashboard.classList.toggle('mk-compact',panel.dataset.full!=='1');
    const action = (text,name,arg) => {
      const b = document.createElement('button');
      b.type='button'; b.textContent=text; b.dataset.action=name;
      if (arg !== undefined) b.dataset.arg=String(arg);
      return b;
    };
    const el = (tag, cls, text) => {
      const node = document.createElement(tag);
      node.className=cls; node.textContent=text || '';
      return node;
    };
    const header = el('div','mini-top');
    header.append(el('strong','',t('review.cash_flow_7_days')),
      action(hidden?t('review.reveal'):t('review.hide'),'toggleHideNominal'));
    const value = el('h2','mini-total',format(net));
    const plot = el('div','mini-plot');
    const selected = el('div','mini-readout');
    selected.setAttribute('aria-live','polite');
    const choose = (idx) => {
      panel.dataset.day=String(idx);
      Array.from(plot.children).forEach((b,i)=>b.setAttribute('aria-pressed',String(i===idx)));
      const d=days[idx];
      selected.textContent=d.key.slice(5).split('-').reverse().join('/')+' · '+t('review.in')+format(d.income)+' · '+t('review.out')+format(d.expense);
    };
    days.forEach((d,i)=>{
      const b=action('','selectMiniDay',i);
      b.setAttribute('aria-label',d.label+' '+d.key);
      const bars=el('span','mini-bars');
      for(const k of ['income','expense']){
        const bar=el('span','mini-'+k);
        bar.style.height=(d[k] ? Math.max(3,Math.round(d[k]*100/max)) : 0)+'%';
        bars.append(bar);
      }
      b.append(bars,el('span','',d.label)); plot.append(b);
    });
    choose(Number(panel.dataset.day || 6));
    const actions=el('div','mini-actions');
    actions.append(action(t('review.income'),'openForm','Pemasukan'),
      action(t('review.expense'),'openForm','Pengeluaran'),
      action(t('review.history'),'switchView','histori'),
      action(t('review.calendar'),'toggleMiniDashboard','calendar'));
    const full = dashboard.classList.contains('mk-compact') ? t('review.open_full_dashboard') : t('review.compact_view');
    panel.replaceChildren(header,value,plot,selected,actions,action(full,'toggleMiniDashboard'));
  }

  function selectMiniDay(day) {
    const panel = document.getElementById('mkMini');
    if (!panel || !/^[0-6]$/.test(String(day))) return;
    panel.dataset.day = String(day);
    renderMiniPanel();
    panel.querySelector('.mini-plot [aria-pressed="true"]')?.focus({preventScroll:true});
  }

  function toggleMiniDashboard(mode) {
    const panel = document.getElementById('mkMini');
    if (!panel) return;
    panel.dataset.full = mode === 'calendar' || panel.dataset.full !== '1' ? '1' : '0';
    renderMiniPanel();
    if (mode === 'calendar') document.getElementById('dashKalenderCard')?.scrollIntoView({block:'start'});
  }

  async function reviewReminderAction(schedule = false) {
    const card = document.getElementById('cashReview');
    if (!card) return;
    const button = card.querySelector('#reviewReminder');
    const status = card.querySelector('#reviewReminderStatus');
    const native = root.Capacitor;
    if (!button || native?.getPlatform?.() !== 'android' || !native.isPluginAvailable?.('LocalNotifications') ||
        !native.Plugins?.LocalNotifications) return;
    const notifications = native.Plugins.LocalNotifications;
    const showStatus = key => {
      status.dataset.i18n = key;
      status.textContent = t(key);
    };
    if (status.dataset.i18n) showStatus(status.dataset.i18n);
    button.hidden = false;
    button.textContent = t('review.device_reminder_tomorrow_7_pm');
    if (schedule && !button.disabled) {
      const id = 339019;
      button.disabled = true;
      try {
        const pending = await notifications.getPending();
        const exists = pending.notifications.some(n => n.id === id);
        if (exists) {
          await notifications.cancel({ notifications: [{ id }] });
          showStatus('review.reminder_cancelled');
        } else {
          const permission = await notifications.requestPermissions();
          if (permission.display !== 'granted') {
            showStatus('review.notifications_are_disabled');
            return;
          }
          const at = new Date();
          at.setDate(at.getDate() + 1);
          at.setHours(19, 0, 0, 0);
          await notifications.schedule({ notifications: [{ id, title:'MyKeuGuech',
            body:t('review.time_to_review_your_records'), schedule:{ at } }] });
          showStatus('review.scheduled_tap_again_to_cancel');
        }
      } catch (_) {
        showStatus('review.check_notification_settings');
      } finally {
        button.disabled = false;
      }
    }
  }

  function renderCashReview() {
    const card = document.getElementById('cashReview');
    if (!card || !card.querySelector) return;
    const title = card.querySelector('summary');
    const result = card.querySelector('[role="status"]');
    const select = card.querySelector('select');
    const controls = card.querySelector('label');
    title.textContent = t('review.monthly_review') + ' · ' + DB.currentPeriod;
    controls.querySelector('span').textContent = t('review.cut_the_largest_category_by');
    const draw = () => {
      controls.hidden = true;
      result.replaceChildren();
      if (!card.open) return;
      const line = (text, bold) => {
        const p = document.createElement('p');
        if (bold) p.className = 'text-base font-bold text-brand dark:text-brand-ink';
        p.textContent = text;
        result.appendChild(p);
      };
      if (root.hideNominal) return line(t('review.amounts_hidden'));
      if (!root.isDataReady) return line(t('review.loading'));
      try {
        const core = root.FinanceAnalysisCore;
        const key = ['review', root.__mkAuthUserId, DB.currentPeriod, DB.payrollDay].join('|');
        const totals = root.mkAgg?.get(key, () => core.reviewTotals(DB));
        const r = core.reviewCashFlow(DB, select.value, totals);
        if (!r.count) return line(t('review.no_idr_cash_flow_this_period'));
        const money = n => formatRupiah(n).replace(',00', '');
        line(t('review.net_cash_flow') + money(r.surplus), true);
        line(r.score === null ? t('review.score_needs_income') :
          t('review.savings_score') + r.score + '/100 · ' +
          t('review.score_threshold'));
        line(t('review.spending') + money(r.expense) + (r.previous === null ? '' :
          t('review.last_period') + money(r.previous)));
        if (r.rise) line(t('review.largest_increase') + r.rise.name + ' +' + money(r.rise.delta));
        if (r.largest) {
          controls.hidden = false;
          line(r.largest.name + ' · ' + money(r.largest.value) + t('review.save') + money(r.saving), true);
        }
        if (r.months) line(r.goal + ' · ≈ ' + r.months + t('review.goal_months'));
        else if (r.goal) line(t('review.goal_needs_surplus'));
      } catch (_) {
        result.textContent = t('review.retry_hint');
      }
    };
    reviewReminderAction();
    // toggle tidak merambat. Fungsi bernama yang sama terdaftar satu kali.
    card.addEventListener('toggle', renderCashReview);
    draw();
  }

  function renderDashboard() {
    renderCashReview();
    renderMiniPanel();
    const period = DB.currentPeriod;
    const totals = computeDashboardTotals();
    const periodAgg = root.mkAgg
      ? root.mkAgg.get('dashPeriod|' + period + '|' + (Number(DB.payrollDay) || 1), () => computeDashboardPeriod(period))
      : computeDashboardPeriod(period);
    const { txs, monthIn, monthOut, prevIn, prevOut } = periodAgg;

    const setText = (id, val) => {
      const el = document.getElementById(id);
      if (el) { el.innerText = val; el.title = val; }
    };
    // Nominal panjang dipendekkan + title nilai penuh (B1) — hero
    // memakai applyHeroNominal (mendukung ketuk untuk expand).
    // Animasi diperbanyak 7 Des 2026 malam: angka penting selain
    // kekayaan bersih ikut count-up HANYA saat nilainya berubah
    // (boot dari 0, ganti periode, simpan transaksi). Bentuk singkat
    // nominal panjang & mode sembunyi tidak diputar. Title selalu
    // nilai akhir; teks berputar hanya visual.
    if (!renderDashboard._prevMoney) renderDashboard._prevMoney = {};
    const setMoney = (id, n, sign) => {
      const el = document.getElementById(id);
      if (!el) return;
      const d = moneyDisplay(n, sign);
      el.title = d.title;
      const prev = renderDashboard._prevMoney[id];
      renderDashboard._prevMoney[id] = n;
      const hidden = typeof root.hideNominal !== 'undefined' && root.hideNominal;
      const from = prev === undefined ? 0 : prev;
      const canCount = !hidden && d.text === d.title && root.mkMotion && root.__mkMotionPure
        && root.__mkMotionPure.shouldCountMoney(from, n, { hidden: false, fullTextLength: d.title.length })
        && root.mkMotion.countMoney(el, from, n, (v) => (sign || '') + formatRupiah(Math.round(v)));
      if (!canCount) el.innerText = d.text;
    };

    lastNetWorth = totals.netWorth;
    applyHeroNominal();
    try { renderCurrencyPanel(); } catch (e) { console.error('renderCurrencyPanel err:', e); }
    try { renderCycleRibbon(); } catch (e) { console.error('renderCycleRibbon err:', e); }
    setMoney('dash-saldo-aktif', totals.saldoKas);
    setMoney('dash-total-investasi', totals.totalInvestasi);
    setMoney('assets-total-investasi', totals.totalInvestasi);
    setMoney('dash-cash-in', monthIn, '+');
    setMoney('dash-cash-out', monthOut, '−');
    try { renderSavedSummary(period, setMoney); } catch (e) { console.error('renderSavedSummary err:', e); }
    setMoney('dash-hutang', totals.utangTotal);
    setMoney('dash-piutang', totals.piutangTotal);
    setText('dash-in-delta', prevCycleDelta(monthIn, prevIn, 'in') || '');
    setText('dash-out-delta', prevCycleDelta(monthOut, prevOut, 'out') || '');
    const outDeltaEl = document.getElementById('dash-out-delta');
    if (outDeltaEl) outDeltaEl.className = 'text-xs font-bold ' + (monthOut > prevOut && prevOut > 0 ? 'text-rose-300' : 'text-emerald-300');
    const inDeltaEl = document.getElementById('dash-in-delta');
    if (inDeltaEl) inDeltaEl.className = 'text-xs font-bold ' + (monthIn >= prevIn ? 'text-emerald-300' : 'text-rose-300');

    const periodLabel = getPeriodLabel(period, DB.payrollDay);
    document.querySelectorAll('.chartMonthLabel').forEach((el) => {
      el.innerText = '(' + periodLabel + ')';
    });

    // Gelombang 2 v3.28: daftar Histori (#listViewIn/#listViewOut) TIDAK
    // lagi digambar di sini — sisa sebelum render malas per view: tiap
    // render Dashboard menggambar 2x50 baris + stagger di view Histori
    // yang tersembunyi, lalu filterHistoriView (panel view histori,
    // ui-feat-analytics.js) menggambarnya ulang saat Histori dibuka.
    // Pemilik tunggalnya kini filterHistoriView.

    // FASE A2: widget baru dashboard — masing-masing dijaga try/catch
    // sendiri supaya kegagalan satu widget tidak menggagalkan render
    // dashboard (pola yang sama dengan renderAll di ui-shell.js).
    try { renderRecentTransactions(txs); } catch (e) { console.error('renderRecentTransactions err:', e); }
    try { renderBudgetStrip(); } catch (e) { console.error('renderBudgetStrip err:', e); }
    try { renderMoneyInsights(monthIn, monthOut, prevIn, prevOut, totals); } catch (e) { console.error('renderMoneyInsights err:', e); }
    try { renderWeeklySummary(); } catch (e) { console.error('renderWeeklySummary err:', e); }
    try { if (typeof renderDashTrendSparkline === 'function') renderDashTrendSparkline(); } catch (e) { console.error('renderDashTrendSparkline err:', e); }
    try { if (typeof renderStartHereCard === 'function') renderStartHereCard(); } catch (e) { console.error('renderStartHereCard err:', e); }

    if (typeof renderAssets === 'function') renderAssets();
    renderFinancialGoals();
    if (root.mkMotion) {
      root.mkMotion.fillBars(document.getElementById('financialGoals'));
      root.mkMotion.fillBars(document.getElementById('budgetStrip'));
    }
  }

  // v3.29: target emas dalam gram. Render hanya MEMBACA pemetaan
  // DB.goalGoldGrams + harga per gram (aset emas / manual) — tidak
  // pernah menyimpan. Bila estimasi rupiah bergeser dari target
  // tersimpan, yang tampil hanya tombol "Perbarui target rupiah"
  // (aksi pengguna di web/ui-goal-gold.js, dimuat malas).
  function goalGoldLocale() {
    return (typeof currentLang !== 'undefined' && currentLang === 'en') ? 'en-US' : 'id-ID';
  }
  function formatGoalGrams(value, fixed2) {
    const n = Number(value) || 0;
    const opts = fixed2 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 3 };
    return new Intl.NumberFormat(goalGoldLocale(), opts).format(n);
  }
  // 'YYYY-MM-DD' (harga manual) dibaca sebagai tanggal lokal;
  // timestamp riwayat aset dikonversi ke tanggal lokal perangkat.
  function formatGoalGoldDate(raw) {
    const s = String(raw || '');
    if (!s) return '';
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(s);
    if (!Number.isFinite(d.getTime())) return '';
    return new Intl.DateTimeFormat(goalGoldLocale(), { day: 'numeric', month: 'short', year: 'numeric' }).format(d);
  }
  function goalGoldSourceText(priceInfo) {
    if (!priceInfo || !priceInfo.price) return t('goal.gold_price_none');
    let src = t('goal.gold_src_manual');
    if (priceInfo.source === 'asset') {
      src = priceInfo.assetName
        ? t('goal.gold_src_asset_named').replace('{name}', priceInfo.assetName)
        : t('goal.gold_src_asset').replace('{count}', String(priceInfo.assetCount || 0));
    }
    const date = formatGoalGoldDate(priceInfo.updatedAt);
    return src + ' · ' + (date ? t('goal.gold_price_date').replace('{date}', date) : t('goal.gold_price_date_unknown'));
  }
  function goalGoldEntryFor(goal) {
    const map = DB.goalGoldGrams && typeof DB.goalGoldGrams === 'object' ? DB.goalGoldGrams : null;
    if (!map || !goal || !Object.prototype.hasOwnProperty.call(map, String(goal.id))) return null;
    return map[String(goal.id)];
  }
  function goalGoldCardModel(goal) {
    const fp = root.FinancePro;
    const entry = goalGoldEntryFor(goal);
    if (!entry || !fp || typeof fp.goalGoldProgress !== 'function') return null;
    const priceInfo = fp.resolveGoalGoldPrice(entry, DB.assets, DB.assetHistory);
    const prog = fp.goalGoldProgress(goal, entry, priceInfo);
    return prog ? { prog, priceInfo } : null;
  }
  function goalGoldInfoHtml(goal, model) {
    const { prog, priceInfo } = model;
    const fmt = (v) => formatRupiah(v).replace(',00', '');
    const lines = [];
    if (prog.price) {
      lines.push(`<p class="font-semibold text-amber-900 dark:text-amber-200 tabular-nums">${escapeHtmlJS(t('goal.gold_estimate')
        .replace('{saved}', fmt(goal.currentAmount)).replace('{amount}', fmt(prog.estimate)).replace('{price}', fmt(prog.price)))}</p>`);
    }
    lines.push(`<p class="mt-0.5 text-amber-800 dark:text-amber-300">${escapeHtmlJS(goalGoldSourceText(priceInfo))}</p>`);
    const button = prog.needsUpdate
      ? `<button type="button" ${mkActionAttrs('refreshGoalGoldTarget', [String(goal.id)])} class="mt-2.5 min-h-11 w-full sm:w-auto px-3.5 rounded-xl bg-brand text-white text-xs font-bold hover:bg-brand-hover transition-colors inline-flex items-center justify-center gap-1.5"><i class="ph ph-arrows-clockwise" aria-hidden="true"></i>${escapeHtmlJS(t('goal.gold_refresh'))}</button>`
      : '';
    return `<div class="mk-goal-gold mt-3 rounded-xl border border-amber-200/80 dark:border-amber-500/25 bg-amber-50 dark:bg-amber-500/10 p-3 text-xs">${lines.join('')}${button}</div>`;
  }

  function renderFinancialGoals() {
    const container = document.getElementById('financialGoals');
    if (!container) return;
    const goals = DB.goals || [];
    if (!goals.length) {
      renderHtml(container, `<p class="md:col-span-2 p-6 text-center rounded-2xl sm:rounded-3xl border border-dashed border-slate-300 dark:border-slate-700 text-sm text-slate-500 dark:text-slate-400">${escapeHtmlJS(t('goal.empty'))}</p>`);
    } else {
      renderHtml(container, goals.map((goal) => {
        const gold = goalGoldCardModel(goal);
        const goldReady = Boolean(gold && gold.prog.percent !== null);
        const progress = goldReady ? gold.prog.percent : FinanceAnalysis.goalProgress(goal.currentAmount, goal.targetAmount);
        const name = escapeHtmlJS(goal.name);
        const id = escapeHtmlJS(goal.id);
        const targetLine = gold
          ? t('goal.gold_target_line').replace('{grams}', formatGoalGrams(gold.prog.grams)).replace('{amount}', formatRupiah(goal.targetAmount).replace(',00', ''))
          : t('goal.target') + ': ' + formatRupiah(goal.targetAmount).replace(',00', '');
        const savedText = goldReady
          ? t('goal.gold_progress').replace('{saved}', formatGoalGrams(gold.prog.gramsSaved, true)).replace('{target}', formatGoalGrams(gold.prog.grams))
          : formatRupiah(goal.currentAmount).replace(',00', '');
        return `
        <article class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5">
          <div class="flex items-start justify-between gap-3">
            <div class="min-w-0">
              <h4 class="font-bold text-slate-800 dark:text-white break-words">${gold ? '<i class="ph ph-coins text-amber-600 dark:text-amber-400 mr-1" aria-hidden="true"></i>' : ''}${name}</h4>
              <p class="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">${escapeHtmlJS(targetLine)}</p>
            </div>
            <div class="flex shrink-0 gap-1">
              <button type="button" data-goal-action="edit" data-goal-id="${id}" aria-label="${escapeHtmlJS(t('goal.edit'))}: ${name}" class="w-11 h-11 rounded-lg text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-500/10">
                <i class="ph ph-pencil" aria-hidden="true"></i>
              </button>
              <button type="button" data-goal-action="delete" data-goal-id="${id}" aria-label="${escapeHtmlJS(t('goal.delete'))}: ${name}" class="w-11 h-11 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/10">
                <i class="ph ph-trash" aria-hidden="true"></i>
              </button>
            </div>
          </div>
          <div class="mt-4 flex items-center justify-between gap-2 text-xs">
            <span class="font-semibold text-slate-700 dark:text-slate-200 tabular-nums">${escapeHtmlJS(savedText)}</span>
            <span class="font-bold text-brand dark:text-brand-ink tabular-nums">${progress.toFixed(0)}%</span>
          </div>
          <div class="mt-2 h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden" role="progressbar" aria-label="${escapeHtmlJS(t('goal.progress'))}: ${name}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${progress.toFixed(0)}"${goldReady ? ` aria-valuetext="${escapeHtmlJS(savedText)}"` : ''}>
            <div class="mk-fill-bar h-full w-full rounded-full bg-brand" data-fraction="${(Math.min(progress, 100) / 100).toFixed(3)}" style="--mk-fill: ${(Math.min(progress, 100) / 100).toFixed(3)}"></div>
          </div>
          ${gold ? goalGoldInfoHtml(goal, gold) : ''}
          <div class="mt-3 flex items-center justify-between gap-3">
            <p class="text-xs text-slate-500 dark:text-slate-400">${goal.targetDate ? `${escapeHtmlJS(t('goal.date'))}: ${escapeHtmlJS(goal.targetDate)}` : ''}</p>
            <button type="button" data-goal-action="progress" data-goal-id="${id}" class="min-h-[44px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700">${escapeHtmlJS(t('goal.update_progress'))}</button>
          </div>
        </article>`;
      }).join(''));
    }

    if (container.dataset.bound !== 'true') {
      container.dataset.bound = 'true';
      container.addEventListener('click', (event) => {
        const button = event.target.closest('[data-goal-action]');
        if (!button) return;
        const id = button.dataset.goalId;
        if (button.dataset.goalAction === 'delete') deleteGoal(id);
        else if (button.dataset.goalAction === 'progress') openGoalForm(id, true);
        else openGoalForm(id, false);
      });
    }
  }

  function buildGoalFormHtml(current, progressOnly, hasWallets, goldSectionHtml) {
    const fmtVal = (v) => (Number(v) > 0 ? formatNominalInputValue(Math.round(Number(v))) : (Number(v) === 0 ? '0' : ''));
    if (progressOnly) {
      return `<div class="text-left space-y-2 text-sm">
        <label for="goalAddAmount" class="block font-semibold">Tambah tabungan baru (Rp)</label>
        <input id="goalAddAmount" type="text" inputmode="numeric" placeholder="Contoh: 500.000" class="swal2-input tabular-nums" style="margin:0 0 8px 0;width:100%">
        ${hasWallets ? `
          <label for="goalWallet" class="block font-semibold">Ambil dari dompet (opsional)</label>
          <select id="goalWallet" class="swal2-input" style="margin:0 0 8px 0;width:100%">
            <option value="">Catat progres saja (tanpa potong dompet)</option>
            ${walletOptions('')}
          </select>` : ''}
        <hr class="my-2 border-slate-200 dark:border-slate-700">
        <label for="goalCurrent" class="block text-xs text-slate-500 dark:text-slate-400">Atau atur ulang total terkumpul langsung (Rp)</label>
        <input id="goalCurrent" type="text" inputmode="numeric" value="${escapeHtmlJS(fmtVal(current.currentAmount))}" class="swal2-input tabular-nums" style="margin:0;width:100%" aria-label="${escapeHtmlJS(t('goal.current'))}">
      </div>`;
    }
    return `<div class="text-left space-y-3">
      <div>
        <label for="goalName" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">${escapeHtmlJS(t('goal.name'))}</label>
        <input id="goalName" maxlength="80" value="${escapeHtmlJS(current.name)}" class="swal2-input" style="margin-top:0.35rem" placeholder="Contoh: Dana Darurat 6 Bulan" aria-label="${escapeHtmlJS(t('goal.name'))}">
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label for="goalTarget" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">${escapeHtmlJS(t('goal.target'))}</label>
          <input id="goalTarget" type="text" inputmode="numeric" value="${escapeHtmlJS(fmtVal(current.targetAmount))}" class="swal2-input tabular-nums" style="margin-top:0.35rem" placeholder="Contoh: 25.000.000" aria-label="${escapeHtmlJS(t('goal.target'))}">
        </div>
        <div>
          <label for="goalCurrent" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">${escapeHtmlJS(t('goal.current'))}</label>
          <input id="goalCurrent" type="text" inputmode="numeric" value="${escapeHtmlJS(fmtVal(current.currentAmount))}" class="swal2-input tabular-nums" style="margin-top:0.35rem" placeholder="0" aria-label="${escapeHtmlJS(t('goal.current'))}">
        </div>
      </div>
      ${goldSectionHtml || ''}
      <div>
        <label for="goalDate" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">${escapeHtmlJS(t('goal.date'))}</label>
        <input id="goalDate" type="date" value="${escapeHtmlJS(current.targetDate)}" class="swal2-input" style="margin-top:0.35rem" aria-label="${escapeHtmlJS(t('goal.date'))}">
      </div>
    </div>`;
  }

  // v3.29: bagian form "Target dalam gram emas" + simpan pemetaan
  // gram ada di web/ui-goal-gold.js (dimuat malas saat form dibuka).
  // Gagal muat = form rupiah biasa tetap jalan.
  async function loadGoalGoldUi() {
    if (root.mkGoalGold) return root.mkGoalGold;
    if (!root.mkLazy || typeof root.mkLazy.ensureModules !== 'function') return null;
    try {
      await root.mkLazy.ensureModules(['ui-goal-gold.js']);
    } catch (e) {
      console.error('ui-goal-gold (lazy) err:', e);
      return null;
    }
    return root.mkGoalGold || null;
  }

  async function openGoalForm(id, progressOnly) {
    const goal = (DB.goals || []).find((item) => item.id === id);
    if (id && !goal) return;
    const current = goal || { name: '', targetAmount: '', currentAmount: 0, targetDate: '' };
    const hasWallets = (DB.wallets || []).length > 0;
    const goldUi = progressOnly ? null : await loadGoalGoldUi();
    const result = await Swal.fire({
      title: progressOnly ? t('goal.update_progress') : goal ? t('goal.edit') : t('goal.add'),
      html: buildGoalFormHtml(current, progressOnly, hasWallets, goldUi ? goldUi.formSectionHtml(current) : ''),
      focusConfirm: false,
      showCancelButton: true,
      confirmButtonText: t('btn.simpan'),
      cancelButtonText: t('btn.batal'),
      customClass: { popup: getSwalClass() },
      didOpen: () => {
        bindNominalInputs(['goalAddAmount', 'goalCurrent', 'goalTarget']);
        if (goldUi) goldUi.bindForm(current.id);
      },
      preConfirm: () => {
        if (progressOnly) {
          const addAmount = parseFormattedNominal((document.getElementById('goalAddAmount') || {}).value);
          const walletId = (document.getElementById('goalWallet') || {}).value || '';
          if (Number.isFinite(addAmount) && addAmount > 0) {
            return { mode: 'contribute', goalId: current.id, amount: addAmount, walletId, tanggal: localToday() };
          }
        }
        const gold = goldUi ? goldUi.readForm() : null;
        if (gold && gold.error) {
          Swal.showValidationMessage(gold.error);
          return false;
        }
        const name = progressOnly ? current.name : document.getElementById('goalName').value.trim();
        const targetAmount = progressOnly ? Number(current.targetAmount)
          : (gold && gold.enabled ? gold.targetAmount : parseFormattedNominal(document.getElementById('goalTarget').value));
        const rawCur = document.getElementById('goalCurrent').value;
        const currentAmount = String(rawCur || '').trim() === '' ? 0 : parseFormattedNominal(rawCur);
        const targetDate = progressOnly ? current.targetDate : document.getElementById('goalDate').value;
        if (!name || !Number.isFinite(targetAmount) || targetAmount <= 0 ||
          !Number.isFinite(currentAmount) || currentAmount < 0) {
          Swal.showValidationMessage(t('goal.form_invalid'));
          return false;
        }
        return { mode: 'save', id: current.id, name, targetAmount, currentAmount, targetDate, gold };
      }
    });
    if (!result.isConfirmed) return;
    try {
      let response;
      const { gold, ...goalValue } = result.value;
      if (goalValue.mode === 'contribute') {
        response = await callServer('api_contributeGoal', goalValue);
      } else {
        // Optimistic locking (Gelombang 7c): kirim versi + snapshot
        // goal yang sedang diedit; konflik ditangani lewat dialog.
        const goalBase = (DB.goals || []).find((g) => String(g.id) === String(goalValue.id));
        const base = goalBase ? Object.assign({}, goalBase) : null;
        const sc = (typeof window !== 'undefined' && window.__mkFeat && window.__mkFeat.syncConflict) || null;
        try {
          response = await callServer('api_saveGoal',
            base ? Object.assign({}, goalValue, { __base: base }) : goalValue,
            base ? base.version : undefined);
        } catch (e) {
          if (!sc) throw e;
          const r = await sc.handleOnlineConflict(e, callServer, refreshFromServer);
          if (!r.handled) throw e;
          response = r.result;
        }
        if (!response) return;
      }
      await refreshFromServer(response);
      // Gram disimpan SESUDAH goal tersimpan (goal baru baru punya id
      // dari respons server). Gagal di sini dilaporkan jujur; goal
      // rupiahnya sudah tersimpan.
      const goldNote = (goldUi && gold && goalValue.mode === 'save')
        ? await goldUi.persistAfterSave((response && response.goal && response.goal.id) || goalValue.id, gold)
        : '';
      await Swal.fire({ icon: 'success', title: t('goal.saved'), text: goldNote || undefined, customClass: { popup: getSwalClass() } });
    } catch (error) {
      showActionError(error);
    }
  }

  // Hapus goal = entri gram-nya ikut dibersihkan (aksi pengguna yang
  // sama). Gagal bersih tidak membatalkan hapus: entri yatim tidak
  // tampil di mana pun dan dipangkas saat simpan gram berikutnya.
  // Patch hapus satu entri (bukan peta utuh): entri goal lain yang
  // diubah perangkat lain tidak ikut tertimpa.
  async function dropGoalGoldEntry(id) {
    const map = DB.goalGoldGrams && typeof DB.goalGoldGrams === 'object' ? DB.goalGoldGrams : null;
    if (!map || !Object.prototype.hasOwnProperty.call(map, String(id))) return;
    const patch = { goalId: String(id), entry: null };
    const saved = await callServer('api_saveGoalGoldGrams', patch);
    if (saved && saved.goalGoldGrams && typeof saved.goalGoldGrams === 'object') {
      DB.goalGoldGrams = saved.goalGoldGrams;
    } else {
      const next = Object.assign({}, map);
      delete next[String(id)];
      DB.goalGoldGrams = next;
    }
  }

  async function deleteGoal(id) {
    const result = await Swal.fire({
      icon: 'warning',
      title: t('goal.confirm_delete'),
      showCancelButton: true,
      confirmButtonColor: '#e11d48',
      confirmButtonText: t('btn.hapus'),
      cancelButtonText: t('btn.batal'),
      customClass: { popup: getSwalClass() }
    });
    if (!result.isConfirmed) return;
    try {
      const goalBase = (DB.goals || []).find((g) => String(g.id) === String(id));
      const sc = (typeof window !== 'undefined' && window.__mkFeat && window.__mkFeat.syncConflict) || null;
      let res;
      try {
        res = await callServer('api_deleteGoal', id, goalBase ? goalBase.version : undefined);
      } catch (e) {
        if (!sc) throw e;
        const r = await sc.handleOnlineConflict(e, callServer, refreshFromServer);
        if (!r.handled) throw e;
        res = r.result;
      }
      await refreshFromServer(res);
      try { await dropGoalGoldEntry(id); } catch (e) { console.error('goalGoldGrams cleanup err:', e); }
    } catch (error) {
      showActionError(error);
    }
  }

  Object.assign(root, {
    selectMiniDay, toggleMiniDashboard, renderCashReview, reviewReminderAction,
    renderDashboard,
    renderRecentTransactions,
    renderBudgetStrip,
    renderMoneyInsights,
    toggleHeroNominal,
    dismissInsight,
    showAllHistori,
    showNetWorthInfo,
    renderFinancialGoals,
    renderAssetsTotalInvestasi,
    openGoalForm,
    deleteGoal,
    buildEmptyTxPlaceholder,
    toggleTxActions,
    closeTxActions,
    buildTxRowHtml: buildDashTxItemHtml,
    buildTransferLogRowHtml: buildTransferRowHtml,
    historiGroupedHtml,
    historiTransferGroupedHtml,
    historiLimitFor,
    historiShowAllButtonHtml,
    transferLabel,
    txCategoryVisual,
    __mkGoalGoldView: { formatGoalGrams, formatGoalGoldDate, goalGoldSourceText, goalGoldCardModel },
    __mkDashPure: { isCountableFlow, isDebtRow, historiGroupedHtml, computeWeeklySummary, buildDashTxItemHtml, buildTransferRowHtml, computeSavedSummary }
  });
})(typeof window !== 'undefined' ? window : globalThis);
