// @depends-on: error-messages.js, lazy-vendors.js, finance-analysis-core.js, native-bridge.js, ui-state.js
/* global DB, Swal, escapeHtmlJS, renderHtml, mkActionAttrs, localToday, getSwalClass */
/* ============================================================
   LAMPIRAN SPT 1770 S — DAFTAR HARTA & UTANG — Gelombang 3 v3.29

   Menyusun draf Bagian B (harta) dan C (utang) per 31 Desember
   dari data yang sudah ada. HANYA MEMBACA DB: suntingan di tabel
   pratinjau disimpan di memori sesi (sessionDrafts) dan tidak
   pernah dikirim ke server; tutup aplikasi = suntingan hilang.

   Sumber baris:
   - Dompet: saldo per 31 Des dari transaksi + transfer bertanggal
     <= tanggal itu (computeWalletBalances yang sama dengan saldo
     dompet). Tunai 011, bank 012, e-wallet 019. Dompet valas
     tidak dikonversi diam-diam: barisnya dikeluarkan dengan
     catatan "konversi manual". Kartu kredit/PayLater bersaldo
     minus masuk daftar utang (102/101), bukan harta.
   - Aset (DB.assets, kondisi saat ini): harga perolehan
     quantity × buyPrice bila ada; selain itu nilai kini dengan
     catatan untuk diganti. Tahun perolehan dari entri tertua
     DB.assetHistory aset itu (riwayat dimuat 100 entri terbaru).
   - Utang/piutang: rumus saldo entitas sama persis dengan
     web/ui-debts.js (IDR saja, "UtangApp|UtangPerson|Piutang -
     Nama", plus kategori utang/piutang tanpa entitas), dipotong
     di 31 Des. UtangApp 101, UtangPerson 109, piutang 021.
   ============================================================ */
(function (root) {
  'use strict';

  const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
  const STYLE_ID = 'mkLampiranSptStyle';

  // Kode harta & utang Lampiran 1770 S (petunjuk pengisian DJP).
  const HARTA_CODES = [
    ['011', 'Uang tunai'], ['012', 'Tabungan'], ['013', 'Giro'], ['014', 'Deposito'],
    ['019', 'Setara kas lainnya'], ['021', 'Piutang'], ['022', 'Piutang afiliasi'],
    ['029', 'Piutang lainnya'], ['031', 'Saham untuk dijual kembali'], ['032', 'Saham'],
    ['033', 'Obligasi perusahaan'], ['034', 'Obligasi pemerintah (SBN)'],
    ['035', 'Surat utang lainnya'], ['036', 'Reksadana'], ['037', 'Instrumen derivatif'],
    ['038', 'Penyertaan modal non-saham'], ['039', 'Investasi lainnya'], ['041', 'Sepeda'],
    ['042', 'Sepeda motor'], ['043', 'Mobil'], ['049', 'Alat transportasi lainnya'],
    ['051', 'Logam mulia'], ['052', 'Batu mulia'], ['053', 'Barang seni dan antik'],
    ['054', 'Kapal pesiar, pesawat, jetski, alat olahraga khusus'],
    ['055', 'Elektronik dan furnitur'], ['059', 'Harta bergerak lainnya'],
    ['061', 'Tanah/bangunan tempat tinggal'], ['062', 'Tanah/bangunan usaha'],
    ['063', 'Tanah/lahan usaha'], ['069', 'Harta tidak bergerak lainnya']
  ];
  const UTANG_CODES = [
    ['101', 'Utang bank/lembaga keuangan bukan bank'], ['102', 'Kartu kredit'],
    ['103', 'Utang afiliasi'], ['109', 'Utang lainnya']
  ];

  const WALLET_CODES = { cash: '011', bank: '012', ewallet: '019' };

  // Tipe aset di form (ui-feat-modals.js addManualAssetUI): Crypto,
  // Emas, USD, Saham ("Saham / Reksa Dana"), Cash ("Cash / Deposito /
  // Tabungan"), Other. Sisanya alias dari restore/data lama.
  const ASSET_TYPE_CODES = {
    emas: '051', gold: '051', saham: '032', stock: '032', reksadana: '036', 'reksa dana': '036',
    obligasi: '034', sbn: '034', bond: '034', crypto: '039', kripto: '039',
    properti: '061', property: '061', kendaraan: '043', vehicle: '043',
    cash: '012', usd: '019', other: '059', lainnya: '059'
  };
  // Tipe gabungan dipilah dari nama/simbol; urutan = prioritas.
  const NAME_RULES = [
    [/reksa\s*dana|reksadana|\bRD\b|mutual\s*fund/i, '036'],
    [/obligasi|\bSBN\b|\bORI\s*\d*\b|\bSBR\s*\d*\b|\bST\s*\d{3}\b|sukuk|\bFR\d{2,}\b/i, '034'],
    [/deposito/i, '014'],
    [/\bgiro\b/i, '013'],
    [/\btunai\b/i, '011'],
    [/rumah|tanah|apartemen|apartment|ruko|kavling|properti|bangunan/i, '061'],
    [/sepeda\s*motor|\bmotor\b/i, '042'],
    [/mobil|kendaraan/i, '043'],
    [/\bemas\b|logam\s*mulia|antam|\bxau\b/i, '051'],
    [/saham/i, '032']
  ];
  const NAME_RULES_BY_TYPE = { saham: ['036', '034', '032'], cash: ['014', '013', '011'] };

  /* ---------------- Fungsi murni (diuji tests/v329-lampiran-spt) ---------------- */

  function isoDay(value) {
    const s = String(value || '').slice(0, 10);
    return ISO_DAY.test(s) ? s : '';
  }

  // Sama dengan Kilas Balik: Desember = tahun berjalan, selain itu
  // tahun lalu (musim lapor SPT Jan–Mar untuk tahun sebelumnya).
  function defaultTaxYear(todayIso) {
    const today = isoDay(todayIso);
    if (!today) return '';
    const y = Number(today.slice(0, 4));
    return String(today.slice(5, 7) === '12' ? y : y - 1);
  }

  function coreLib(core) {
    const lib = core || root.FinanceAnalysisCore;
    if (!lib || typeof lib.computeWalletBalances !== 'function') throw new Error('FinanceAnalysisCore belum termuat');
    return lib;
  }

  function isCreditKind(kind) {
    const k = String(kind || '').toLowerCase();
    return k === 'credit_card' || k === 'paylater';
  }

  // Jenis dompet tak dikenal diperlakukan bank, sama dengan label
  // dompet di ui-wallets.js (walletKindLabel).
  function walletHartaCode(kind) {
    if (isCreditKind(kind)) return '';
    return WALLET_CODES[String(kind || '').toLowerCase()] || '012';
  }

  function walletBalancesAsOf(wallets, transactions, transfers, asOf, core) {
    const lib = coreLib(core);
    const cut = isoDay(asOf);
    const upTo = (x) => { const d = isoDay(x && x.tanggal); return Boolean(d) && d <= cut; };
    return lib.computeWalletBalances(
      Array.isArray(wallets) ? wallets : [],
      (Array.isArray(transactions) ? transactions : []).filter(upTo),
      (Array.isArray(transfers) ? transfers : []).filter(upTo)
    );
  }

  // Tanggal aktivitas tertua per dompet (transaksi atau transfer
  // masuk/keluar) sampai batas tanggal — dipakai sebagai tahun
  // perolehan rekening.
  function walletFirstActivity(transactions, transfers, asOf) {
    const cut = isoDay(asOf);
    const first = {};
    const note = (id, d) => { if (id && (!first[id] || d < first[id])) first[id] = d; };
    (Array.isArray(transactions) ? transactions : []).forEach((tx) => {
      const d = isoDay(tx && tx.tanggal);
      if (d && d <= cut) note(tx.walletId, d);
    });
    (Array.isArray(transfers) ? transfers : []).forEach((x) => {
      const d = isoDay(x && x.tanggal);
      if (d && d <= cut) { note(x.fromWallet, d); note(x.toWallet, d); }
    });
    return first;
  }

  function assetTaxCode(asset) {
    const type = String((asset && asset.type) || '').trim().toLowerCase();
    const text = [asset && asset.name, asset && asset.symbol].filter(Boolean).join(' ');
    const known = Object.prototype.hasOwnProperty.call(ASSET_TYPE_CODES, type);
    const base = known ? ASSET_TYPE_CODES[type] : '059';
    const mixed = !known || type === 'saham' || type === 'cash' || type === 'other' || type === 'lainnya';
    if (mixed) {
      const allowed = NAME_RULES_BY_TYPE[type] || null;
      for (const [re, code] of NAME_RULES) {
        if (re.test(text) && (!allowed || allowed.includes(code))) return { code, guessed: code !== base };
      }
    }
    return { code: base, guessed: false };
  }

  function assetReportedValue(asset) {
    const qty = Number(asset && asset.quantity) || 0;
    const buy = Number(asset && asset.buyPrice) || 0;
    if (qty > 0 && buy > 0) return { value: Math.round(qty * buy), basis: 'cost' };
    return { value: Math.round(Number(asset && asset.value) || 0), basis: 'current' };
  }

  function assetAcquisitionYear(asset, assetHistory) {
    const id = String((asset && asset.id) || '');
    if (!id) return '';
    const dates = (Array.isArray(assetHistory) ? assetHistory : [])
      .filter((h) => h && String(h.asset_id || '') === id)
      .map((h) => isoDay(h.created_at))
      .filter(Boolean)
      .sort();
    return dates.length ? dates[0].slice(0, 4) : '';
  }

  function formatQty(n) {
    return new Intl.NumberFormat('id-ID', { maximumFractionDigits: 8 }).format(Number(n) || 0);
  }

  function assetDetail(asset) {
    const type = String(asset.type || '').toLowerCase();
    const qty = Number(asset.quantity) || 0;
    const sym = String(asset.symbol || '').trim();
    if (type === 'emas' && qty > 0) return formatQty(qty) + ' gram';
    if (type === 'crypto' && qty > 0) return formatQty(qty) + (sym ? ' ' + sym : '');
    if (type === 'usd' && qty > 0) return 'USD ' + formatQty(qty) + '; valas, cek kurs pajak 31 Des';
    if (type === 'saham' && sym) return sym + (qty > 0 ? ' ' + formatQty(qty) + ' unit' : '');
    return '';
  }

  // Rumus saldo = web/ui-debts.js computeDebtBalances + rekonsiliasi
  // kategori tanpa entitas, dibatasi transaksi <= asOf.
  function debtBalancesAsOf(transactions, entities, wallets, asOf, core) {
    const lib = coreLib(core);
    const cut = isoDay(asOf);
    const groups = { UtangApp: new Map(), UtangPerson: new Map(), Piutang: new Map() };
    const ents = entities || {};
    Object.keys(groups).forEach((g) => {
      (Array.isArray(ents[g]) ? ents[g] : []).forEach((name) => {
        groups[g].set(String(name), { name: String(name), balance: 0, firstDate: '' });
      });
    });
    const other = new Map();
    (Array.isArray(transactions) ? transactions : []).forEach((tx) => {
      const d = isoDay(tx && tx.tanggal);
      if (!d || d > cut || !lib.isIdrTx(tx, wallets)) return;
      const raw = String(tx.kategori || '');
      const amount = Number(tx.nominal) || 0;
      const m = /^(UtangApp|UtangPerson|Piutang) - (.+)$/i.exec(raw);
      let entry;
      let isPiutang;
      if (m) {
        const group = Object.keys(groups).find((g) => g.toLowerCase() === m[1].toLowerCase());
        isPiutang = group === 'Piutang';
        entry = groups[group].get(m[2]) || { name: m[2], balance: 0, firstDate: '' };
        groups[group].set(m[2], entry);
      } else {
        const cat = raw.trim();
        if (/^(?:Utang#[AU]|Piutang#P): .+$/.test(cat) || !/^(utang|piutang)/i.test(cat)) return;
        isPiutang = /^piutang/i.test(cat);
        entry = other.get(cat) || { name: cat, balance: 0, firstDate: '', piutang: isPiutang };
        other.set(cat, entry);
      }
      entry.balance += isPiutang
        ? (tx.tipe === 'Pengeluaran' ? amount : -amount)
        : (tx.tipe === 'Pemasukan' ? amount : -amount);
      if (!entry.firstDate || d < entry.firstDate) entry.firstDate = d;
    });
    const list = (map) => Array.from(map.values()).map((e) => Object.assign({}, e, { balance: Math.round(e.balance) }));
    return { UtangApp: list(groups.UtangApp), UtangPerson: list(groups.UtangPerson), Piutang: list(groups.Piutang), other: list(other) };
  }

  function buildSptRows(input) {
    const o = input || {};
    const core = coreLib(o.core);
    const year = /^\d{4}$/.test(String(o.year || '')) ? String(o.year) : defaultTaxYear(o.today);
    const asOf = year + '-12-31';
    const wallets = Array.isArray(o.wallets) ? o.wallets : [];
    const txs = Array.isArray(o.transactions) ? o.transactions : [];
    const transfers = Array.isArray(o.transfers) ? o.transfers : [];
    const balances = walletBalancesAsOf(wallets, txs, transfers, asOf, core);
    const firstUse = walletFirstActivity(txs, transfers, asOf);
    const harta = [];
    const utang = [];

    wallets.forEach((w) => {
      if (!w) return;
      const cur = core.walletCurrency(w);
      const bal = Number(balances[w.id]) || 0;
      const since = firstUse[w.id] || '';
      const name = String(w.name || '').trim();
      if (isCreditKind(w.kind)) {
        if (bal >= 0) return;
        const card = String(w.kind).toLowerCase() === 'credit_card';
        const idr = cur === 'IDR';
        utang.push({
          id: 'c:' + w.id, source: 'credit', code: card ? '102' : '101', name, address: '',
          year: since.slice(0, 4), value: idr ? Math.round(-bal) : 0,
          note: idr
            ? (card ? 'tagihan kartu kredit per 31 Des' : 'tagihan PayLater per 31 Des')
            : 'tagihan ' + core.formatMoney(-bal, cur) + ' per 31 Des, konversi manual ke rupiah',
          included: idr
        });
        return;
      }
      const code = walletHartaCode(w.kind);
      if (cur !== 'IDR') {
        harta.push({
          id: 'w:' + w.id, source: 'wallet', code, name, year: since.slice(0, 4), value: 0,
          note: 'dompet ' + cur + ': saldo ' + core.formatMoney(bal, cur) + ' per 31 Des, konversi manual ke rupiah',
          included: false, manual: true
        });
        return;
      }
      const value = Math.round(bal);
      const notes = [];
      if (value < 0) notes.push('saldo negatif, periksa catatan');
      if (!since) notes.push('tidak ada catatan sampai 31 Des; saldo = saldo awal, periksa');
      harta.push({
        id: 'w:' + w.id, source: 'wallet', code, name, year: since.slice(0, 4), value,
        note: notes.join('; '), included: value > 0
      });
    });

    (Array.isArray(o.assets) ? o.assets : []).forEach((a) => {
      if (!a) return;
      const coded = assetTaxCode(a);
      const reported = assetReportedValue(a);
      const acquired = assetAcquisitionYear(a, o.assetHistory);
      const late = Boolean(acquired) && acquired > year;
      const notes = [];
      const detail = assetDetail(a);
      if (detail) notes.push(detail);
      if (reported.basis === 'current') notes.push('nilai kini, ganti dengan harga perolehan');
      if (coded.guessed) notes.push('kode ditebak dari nama, periksa');
      if (late) notes.push('tercatat pertama setelah 31 Des ' + year);
      harta.push({
        id: 'a:' + a.id, source: 'asset', code: coded.code, name: String(a.name || '').trim(),
        year: acquired, value: reported.value, note: notes.join('; '),
        included: !late && reported.value > 0
      });
    });

    const debts = debtBalancesAsOf(txs, o.entities, wallets, asOf, core);
    debts.Piutang.forEach((p) => {
      if (p.balance <= 0) return;
      harta.push({ id: 'p:' + p.name, source: 'piutang', code: '021', name: 'Piutang ' + p.name, year: p.firstDate.slice(0, 4), value: p.balance, note: '', included: true });
    });
    debts.other.forEach((e) => {
      if (e.balance <= 0) return;
      const row = { id: 'o:' + e.name, year: e.firstDate.slice(0, 4), value: e.balance, note: 'kategori tanpa entitas', included: true };
      if (e.piutang) harta.push(Object.assign(row, { source: 'piutang', code: '029', name: e.name }));
      else utang.push(Object.assign(row, { source: 'debt', code: '109', name: e.name, address: '' }));
    });
    ['UtangApp', 'UtangPerson'].forEach((g) => {
      debts[g].forEach((e) => {
        if (e.balance <= 0) return;
        utang.push({
          id: 'd:' + g + ':' + e.name, source: 'debt', code: g === 'UtangApp' ? '101' : '109',
          name: e.name, address: '', year: e.firstDate.slice(0, 4), value: e.balance, note: '', included: true
        });
      });
    });

    return { year, asOf, harta, utang };
  }

  function sptTotals(state) {
    const sum = (rows) => (rows || []).reduce((s, r) => s + (r && r.included ? Math.round(Number(r.value) || 0) : 0), 0);
    return { harta: sum(state && state.harta), utang: sum(state && state.utang) };
  }

  // Kembaran persis web/ui-export.js csvEscapeCell (keduanya modul
  // lazy; helper bersama di modul eager akan menambah first-load).
  // Awalan formula = + - @ | % (boleh diawali spasi) dan tab/CR
  // dinetralkan di awal sel dan sesudah setiap ';' — pemisah daftar
  // Excel locale id-ID — lalu sel ber-';' dikutip.
  function csvEscapeCell(val) {
    const s = String(val == null ? '' : val);
    const safe = s.replace(/(^|;)(?=[\t\r]|\s*[=+\-@|%])/g, "$1'");
    return /[",;\r\n]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe;
  }

  function buildSptCsv(state) {
    const head = ['bagian', 'no', 'kode', 'nama', 'tahun', 'nilai_rupiah', 'keterangan', 'alamat_pemberi_pinjaman'];
    const lines = [head.join(',')];
    const push = (section, rows) => {
      (rows || []).filter((r) => r.included).forEach((r, i) => {
        lines.push([section, i + 1, r.code, r.name, r.year, Math.round(Number(r.value) || 0), r.note,
          section === 'UTANG' ? (r.address || '') : ''].map(csvEscapeCell).join(','));
      });
    };
    push('HARTA', state.harta);
    push('UTANG', state.utang);
    const totals = sptTotals(state);
    lines.push(['TOTAL_HARTA', '', '', '', '', totals.harta, '', ''].map(csvEscapeCell).join(','));
    lines.push(['TOTAL_UTANG', '', '', '', '', totals.utang, '', ''].map(csvEscapeCell).join(','));
    return '\ufeff' + lines.join('\r\n');
  }

  // "12.500.000,50" -> 12500000 (desimal dibuang: SPT dalam rupiah penuh).
  function parseRupiahInput(raw) {
    const head = String(raw == null ? '' : raw).split(',')[0];
    const digits = head.replace(/\D/g, '');
    return digits ? Number(digits) : 0;
  }

  function formatThousands(n) {
    return new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(Math.round(Number(n) || 0));
  }

  const PDF_DISCLAIMER = 'Alat bantu menyusun, bukan nasihat pajak. Cocokkan setiap nilai dengan rekening koran, '
    + 'bukti kepemilikan, atau dokumen pinjaman sebelum dilaporkan. Saldo dompet dihitung dari catatan transaksi '
    + 'dan transfer sampai 31 Desember; daftar aset memakai data aset saat ini; aset tanpa harga perolehan memakai '
    + 'nilai kini dan perlu diganti.';

  function buildSptPdf(JsPDF, state, printedOn) {
    const doc = new JsPDF('p', 'mm', 'a4');
    const W = doc.internal.pageSize.getWidth();
    const H = doc.internal.pageSize.getHeight();
    const totals = sptTotals(state);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(16);
    doc.setTextColor(15, 23, 42);
    doc.text('Daftar Harta dan Utang', 14, 20);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(71, 85, 105);
    doc.text('Per 31 Desember ' + state.year + ' - draf Lampiran SPT 1770 S Bagian B dan C', 14, 26.5);
    if (printedOn) doc.text('Dibuat ' + printedOn, W - 14, 20, { align: 'right' });
    const lines = doc.splitTextToSize(PDF_DISCLAIMER, W - 36);
    const boxH = lines.length * 3.6 + 6.5;
    doc.setFillColor(255, 251, 235);
    doc.setDrawColor(253, 230, 138);
    doc.roundedRect(14, 31, W - 28, boxH, 2, 2, 'FD');
    doc.setFontSize(8.5);
    doc.setTextColor(120, 53, 15);
    doc.text(lines, 18, 36.5);

    const tableBase = {
      theme: 'grid',
      showFoot: 'lastPage',
      headStyles: { fillColor: [15, 23, 42], textColor: 255, fontStyle: 'bold', halign: 'center', valign: 'middle' },
      footStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
      styles: { font: 'helvetica', fontSize: 8, cellPadding: 2.4, overflow: 'linebreak', textColor: [15, 23, 42] },
      alternateRowStyles: { fillColor: [248, 250, 252] }
    };
    const harta = state.harta.filter((r) => r.included);
    const utang = state.utang.filter((r) => r.included);
    let y = 31 + boxH + 9;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text('B. Daftar harta pada akhir tahun', 14, y);
    doc.autoTable(Object.assign({}, tableBase, {
      startY: y + 3,
      head: [['No', 'Kode', 'Nama Harta', 'Tahun Perolehan', 'Harga Perolehan (Rp)', 'Keterangan']],
      body: harta.length
        ? harta.map((r, i) => [i + 1, r.code, r.name, r.year || '-', formatThousands(r.value), r.note || ''])
        : [['', '', '(tidak ada)', '', '', '']],
      foot: [['', '', 'Jumlah', '', { content: formatThousands(totals.harta), styles: { halign: 'right' } }, '']],
      columnStyles: {
        0: { cellWidth: 9, halign: 'center' }, 1: { cellWidth: 13, halign: 'center' },
        3: { cellWidth: 20, halign: 'center' }, 4: { cellWidth: 34, halign: 'right' }
      }
    }));
    y = doc.lastAutoTable.finalY + 11;
    if (y > H - 40) { doc.addPage(); y = 20; }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text('C. Daftar utang pada akhir tahun', 14, y);
    doc.autoTable(Object.assign({}, tableBase, {
      startY: y + 3,
      head: [['No', 'Kode', 'Nama Pemberi Pinjaman', 'Alamat', 'Tahun Pinjam', 'Jumlah (Rp)', 'Keterangan']],
      body: utang.length
        ? utang.map((r, i) => [i + 1, r.code, r.name, r.address || '-', r.year || '-', formatThousands(r.value), r.note || ''])
        : [['', '', '(tidak ada)', '', '', '', '']],
      foot: [['', '', 'Jumlah', '', '', { content: formatThousands(totals.utang), styles: { halign: 'right' } }, '']],
      columnStyles: {
        0: { cellWidth: 9, halign: 'center' }, 1: { cellWidth: 13, halign: 'center' },
        4: { cellWidth: 17, halign: 'center' }, 5: { cellWidth: 30, halign: 'right' }
      }
    }));
    const pages = doc.internal.getNumberOfPages();
    for (let i = 1; i <= pages; i += 1) {
      doc.setPage(i);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(100, 116, 139);
      doc.text('Halaman ' + i + ' dari ' + pages + ' | Draf disusun dengan MyKeuGuech, bukan dokumen resmi DJP', W / 2, H - 9, { align: 'center' });
    }
    return doc;
  }

  /* ---------------- Pratinjau (SweetAlert) ---------------- */

  const STYLE_CSS = `
.mk-spt-popup.swal2-popup { padding: 1rem 0.75rem 1.25rem; }
@media (min-width: 640px) { .mk-spt-popup.swal2-popup { padding: 1.5rem; } }
.mk-spt-popup .swal2-html-container { margin: 0.75rem 0 0; padding: 0; overflow: visible; }
.mk-spt-row, .mk-spt-head { display: grid; gap: 8px; grid-template-columns: 44px 56px minmax(0, 1fr); grid-template-areas: "inc code code" "name name name" "year year val" "note note note"; }
.mk-spt-row[data-section="utang"] { grid-template-areas: "inc code code" "name name name" "addr addr addr" "year year val" "note note note"; }
.mk-spt-row { padding: 10px; border-radius: 16px; border: 1px solid rgb(226 232 240); background: #ffffff; }
html.dark .mk-spt-row { background: rgb(15 23 42); border-color: rgb(51 65 85); }
.mk-spt-row.mk-spt-off { border-style: dashed; background: rgb(248 250 252); }
html.dark .mk-spt-row.mk-spt-off { background: rgb(2 6 23); }
.mk-spt-head { display: none; align-items: end; }
.mk-spt-yearsel { width: auto; min-width: 7.5rem; }
.mk-spt-a-inc { grid-area: inc; display: flex; align-items: center; justify-content: center; min-height: 44px; }
.mk-spt-a-code { grid-area: code; } .mk-spt-a-name { grid-area: name; } .mk-spt-a-addr { grid-area: addr; }
.mk-spt-a-year { grid-area: year; } .mk-spt-a-val { grid-area: val; } .mk-spt-a-note { grid-area: note; }
.mk-spt-input { height: 44px; width: 100%; min-width: 0; padding: 0 12px; border-radius: 12px; border: 1px solid rgb(203 213 225); background: #ffffff; color: rgb(15 23 42); font-size: 16px; }
html.dark .mk-spt-input { background: rgb(2 6 23); border-color: rgb(71 85 105); color: rgb(241 245 249); }
.mk-spt-input:focus { outline: 2px solid rgb(var(--color-brand-rgb) / 0.55); outline-offset: 1px; }
.mk-spt-input::placeholder { color: rgb(100 116 139); }
html.dark .mk-spt-input::placeholder { color: rgb(148 163 184); }
.mk-spt-popup input[type="checkbox"] { width: 20px; height: 20px; accent-color: rgb(var(--color-brand-rgb)); }
@media (min-width: 900px) {
  .mk-spt-row, .mk-spt-head { grid-template-columns: 44px 200px minmax(0, 1.5fr) 80px 150px minmax(0, 1fr); grid-template-areas: "inc code name year val note"; }
  .mk-spt-row[data-section="utang"], .mk-spt-head[data-section="utang"] { grid-template-columns: 44px 200px minmax(0, 1.2fr) minmax(0, 1fr) 80px 150px minmax(0, 1fr); grid-template-areas: "inc code name addr year val note"; }
  .mk-spt-row { padding: 6px 8px; border-radius: 12px; }
  .mk-spt-head { display: grid; padding: 0 9px; }
  .mk-spt-input { font-size: 14px; }
}
`;

  // Draf per tahun selama sesi aplikasi (tidak dipersist, tidak ke server).
  const sessionDrafts = new Map();
  let spt = null;

  function tr(key, vars) {
    let s = typeof root.t === 'function' ? root.t(key) : key;
    Object.keys(vars || {}).forEach((k) => { s = s.split('{' + k + '}').join(String(vars[k])); });
    return s;
  }
  function esc(v) { return escapeHtmlJS(v); }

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

  function draftFor(year) {
    if (!sessionDrafts.has(year)) {
      const data = root.DB || {};
      const built = buildSptRows({
        wallets: data.wallets, transactions: data.transactions, transfers: data.transfers,
        assets: data.assets, assetHistory: data.assetHistory, entities: data.entities, year
      });
      sessionDrafts.set(year, { year, harta: built.harta, utang: built.utang });
    }
    return sessionDrafts.get(year);
  }

  function taxYearOptions(today) {
    const max = today.slice(0, 4);
    const years = new Set([defaultTaxYear(today)]);
    ((root.DB && root.DB.transactions) || []).forEach((tx) => {
      const y = isoDay(tx && tx.tanggal).slice(0, 4);
      if (y && y <= max) years.add(y);
    });
    return Array.from(years).filter(Boolean).sort().reverse();
  }

  function headMarkup(section) {
    const cell = (area, key) => `<span class="mk-spt-a-${area} text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-400">${esc(tr(key))}</span>`;
    return `<div class="mk-spt-head" data-section="${section}" aria-hidden="true">
      ${cell('inc', 'spt.col_include_short')}${cell('code', 'spt.col_code')}
      ${cell('name', section === 'harta' ? 'spt.col_name' : 'spt.col_lender')}
      ${section === 'utang' ? cell('addr', 'spt.col_address') : ''}
      ${cell('year', section === 'harta' ? 'spt.col_year_harta' : 'spt.col_year_utang')}
      ${cell('val', section === 'harta' ? 'spt.col_value_harta' : 'spt.col_value_utang')}
      ${cell('note', 'spt.col_note')}
    </div>`;
  }

  function rowMarkup(section, r, i) {
    const codes = section === 'harta' ? HARTA_CODES : UTANG_CODES;
    const attrs = (field, on) => mkActionAttrs('sptEditRow', [section, i, field, field === 'included' ? '$checked' : '$value'], on);
    const label = (key) => esc(tr(key) + ' — ' + (r.name || '#' + (i + 1)));
    const codeKnown = codes.some(([c]) => c === r.code);
    const options = (codeKnown ? codes : [[r.code, '']].concat(codes))
      .map(([c, l]) => `<option value="${esc(c)}" ${c === r.code ? 'selected' : ''}>${esc(l ? c + ' · ' + l : c)}</option>`).join('');
    return `<div class="mk-spt-row ${r.included ? '' : 'mk-spt-off'}" data-section="${section}" data-spt-index="${i}">
      <label class="mk-spt-a-inc cursor-pointer"><input type="checkbox" ${r.included ? 'checked' : ''} ${attrs('included', 'change')} aria-label="${label('spt.col_include')}"></label>
      <select class="mk-spt-a-code mk-spt-input" ${attrs('code', 'change')} aria-label="${label('spt.col_code')}">${options}</select>
      <input type="text" class="mk-spt-a-name mk-spt-input" value="${esc(r.name)}" maxlength="120" placeholder="${esc(tr(section === 'harta' ? 'spt.col_name' : 'spt.col_lender'))}" ${attrs('name', 'input')} aria-label="${label(section === 'harta' ? 'spt.col_name' : 'spt.col_lender')}">
      ${section === 'utang' ? `<input type="text" class="mk-spt-a-addr mk-spt-input" value="${esc(r.address || '')}" maxlength="200" placeholder="${esc(tr('spt.col_address'))}" ${attrs('address', 'input')} aria-label="${label('spt.col_address')}">` : ''}
      <input type="text" class="mk-spt-a-year mk-spt-input tabular-nums" data-spt-numeric="1" value="${esc(r.year || '')}" maxlength="4" placeholder="${esc(tr('spt.year_ph'))}" ${attrs('year', 'input')} aria-label="${label(section === 'harta' ? 'spt.col_year_harta' : 'spt.col_year_utang')}">
      <input type="text" class="mk-spt-a-val mk-spt-input tabular-nums text-right font-bold" data-spt-numeric="1" value="${esc(formatThousands(r.value))}" maxlength="22" ${attrs('value', 'input')} aria-label="${label(section === 'harta' ? 'spt.col_value_harta' : 'spt.col_value_utang')}">
      <input type="text" class="mk-spt-a-note mk-spt-input" value="${esc(r.note || '')}" maxlength="200" placeholder="${esc(tr('spt.col_note'))}" ${attrs('note', 'input')} aria-label="${label('spt.col_note')}">
    </div>`;
  }

  function sectionMarkup(section, rows) {
    const isHarta = section === 'harta';
    return `<section class="space-y-2" aria-labelledby="mkSpt-${section}-title">
      <div class="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id="mkSpt-${section}-title" class="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white">${esc(tr(isHarta ? 'spt.harta' : 'spt.utang'))}</h3>
        <p class="text-sm font-bold text-slate-700 dark:text-slate-200">${esc(tr(isHarta ? 'spt.total_harta' : 'spt.total_utang'))}: <span id="mkSpt-${section}-total" class="tabular-nums text-slate-900 dark:text-white"></span></p>
      </div>
      ${rows.length ? headMarkup(section) + rows.map((r, i) => rowMarkup(section, r, i)).join('') : `<p class="p-4 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 text-sm font-semibold text-slate-600 dark:text-slate-400">${esc(tr(isHarta ? 'spt.empty_harta' : 'spt.empty_utang'))}</p>`}
    </section>`;
  }

  function renderSptBody() {
    const box = root.document.getElementById('mkSptBody');
    if (!box || !spt) return;
    const privacy = Boolean(root.hideNominal);
    renderHtml(box, `
      <p class="text-sm font-semibold text-slate-700 dark:text-slate-200">${esc(tr('spt.subtitle', { year: spt.year }))}</p>
      <div class="p-3 rounded-2xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-xs sm:text-sm font-semibold text-amber-900 dark:text-amber-100 flex gap-2" role="note">
        <i class="ph ph-warning text-base shrink-0 mt-0.5" aria-hidden="true"></i>
        <span>${esc(tr('spt.disclaimer'))} ${esc(tr('spt.session_note'))}${privacy ? ' ' + esc(tr('spt.privacy_note')) : ''}</span>
      </div>
      ${sectionMarkup('harta', spt.harta)}
      ${sectionMarkup('utang', spt.utang)}
      <div class="flex flex-col sm:flex-row sm:items-center gap-2 pt-1">
        <button type="button" id="mkSptPdfBtn" ${mkActionAttrs('sptDownloadPdf')} class="min-h-11 px-4 rounded-xl bg-brand hover:bg-brand-hover text-white text-sm font-bold flex items-center justify-center gap-2 transition-colors aria-disabled:opacity-60"><i class="ph ph-file-pdf text-lg" aria-hidden="true"></i><span>${esc(tr('spt.pdf'))}</span></button>
        <button type="button" ${mkActionAttrs('sptDownloadCsv')} class="min-h-11 px-4 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 text-sm font-bold flex items-center justify-center gap-2 hover:border-brand transition-colors"><i class="ph ph-file-csv text-lg" aria-hidden="true"></i><span>${esc(tr('spt.csv'))}</span></button>
        <button type="button" ${mkActionAttrs('sptReset')} class="min-h-11 px-3 rounded-xl text-slate-700 dark:text-slate-200 text-sm font-semibold flex items-center justify-center gap-2 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors sm:ml-auto"><i class="ph ph-clock-counter-clockwise text-lg" aria-hidden="true"></i><span>${esc(tr('spt.reset'))}</span></button>
      </div>
      <p id="mkSptStatus" class="min-h-4 text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-200" role="status" aria-live="polite"></p>`);
    box.querySelectorAll('[data-spt-numeric]').forEach((el) => { el.inputMode = 'numeric'; });
    updateSptTotals();
  }

  function updateSptTotals() {
    if (!spt) return;
    const totals = sptTotals(spt);
    const doc = root.document;
    const h = doc.getElementById('mkSpt-harta-total');
    const u = doc.getElementById('mkSpt-utang-total');
    if (h) h.textContent = 'Rp ' + formatThousands(totals.harta);
    if (u) u.textContent = 'Rp ' + formatThousands(totals.utang);
  }

  function setStatus(text) {
    const el = root.document.getElementById('mkSptStatus');
    if (el) el.textContent = text || '';
  }

  function sptEditRow(section, index, field, value) {
    if (!spt) return;
    const rows = section === 'utang' ? spt.utang : spt.harta;
    const row = rows[Number(index)];
    if (!row) return;
    if (field === 'included') {
      row.included = Boolean(value);
      const el = root.document.querySelector('.mk-spt-row[data-section="' + (section === 'utang' ? 'utang' : 'harta') + '"][data-spt-index="' + Number(index) + '"]');
      if (el) el.classList.toggle('mk-spt-off', !row.included);
    } else if (field === 'value') {
      row.value = parseRupiahInput(value);
    } else if (field === 'year') {
      row.year = String(value || '').replace(/\D/g, '').slice(0, 4);
    } else if (field === 'code' || field === 'name' || field === 'note' || field === 'address') {
      row[field] = String(value == null ? '' : value).slice(0, 200);
    }
    updateSptTotals();
  }

  function sptSetYear(year) {
    if (!/^\d{4}$/.test(String(year || ''))) return;
    spt = draftFor(String(year));
    renderSptBody();
  }

  function sptReset() {
    if (!spt) return;
    sessionDrafts.delete(spt.year);
    spt = draftFor(spt.year);
    renderSptBody();
  }

  function hasIncluded() {
    return Boolean(spt) && (spt.harta.some((r) => r.included) || spt.utang.some((r) => r.included));
  }

  function exportName(ext) {
    return 'Lampiran_SPT_Harta_Utang_' + spt.year + '.' + ext;
  }

  async function sptDownloadCsv() {
    if (!spt) return;
    if (!hasIncluded()) { setStatus(tr('spt.nothing')); return; }
    try {
      await root.saveOrShareFile(buildSptCsv(spt), exportName('csv'), 'text/csv;charset=utf-8');
      setStatus('');
    } catch (err) {
      if (root.console && root.console.error) root.console.error('[lampiran-spt] CSV gagal:', err);
      setStatus(tr('spt.export_fail'));
    }
  }

  // jsPDF + autotable dimuat malas (web/lazy-vendors.js). Status
  // ditulis di dalam modal — Swal.fire di sini akan menimpa
  // pratinjau yang sedang terbuka. Tombol memakai aria-disabled
  // (bukan disabled) supaya fokus tetap di tombol; pdfBusy yang
  // menahan klik ganda.
  let pdfBusy = false;
  async function sptDownloadPdf() {
    if (!spt || pdfBusy) return;
    if (!hasIncluded()) { setStatus(tr('spt.nothing')); return; }
    const btn = root.document.getElementById('mkSptPdfBtn');
    pdfBusy = true;
    if (btn) { btn.setAttribute('aria-disabled', 'true'); btn.setAttribute('aria-busy', 'true'); }
    try {
      if (!root.jspdf || !root.jspdf.jsPDF) {
        setStatus(tr('spt.pdf_loading'));
        if (typeof root.ensureJsPdf !== 'function') throw new Error('ensureJsPdf tidak tersedia');
        await root.ensureJsPdf();
      }
      if (!root.jspdf || !root.jspdf.jsPDF) throw new Error('jsPDF tidak termuat');
      const printedOn = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date());
      const doc = buildSptPdf(root.jspdf.jsPDF, spt, printedOn);
      await root.saveOrShareFile(doc.output('blob'), exportName('pdf'), 'application/pdf');
      setStatus('');
    } catch (err) {
      if (root.console && root.console.error) root.console.error('[lampiran-spt] PDF gagal:', err);
      setStatus(tr('spt.export_fail'));
    } finally {
      pdfBusy = false;
      if (btn) { btn.removeAttribute('aria-disabled'); btn.removeAttribute('aria-busy'); }
    }
  }

  async function openLampiranSpt(year) {
    const doc = root.document;
    if (!doc || !doc.body) return;
    const today = todayIso();
    const chosen = /^\d{4}$/.test(String(year || '')) ? String(year) : defaultTaxYear(today);
    try {
      spt = draftFor(chosen);
    } catch (err) {
      if (typeof root.showActionError === 'function') root.showActionError(err);
      return;
    }
    ensureStyle();
    const years = taxYearOptions(today);
    if (!years.includes(chosen)) years.unshift(chosen);
    const options = years.map((y) => `<option value="${esc(y)}" ${y === chosen ? 'selected' : ''}>${esc(y)}</option>`).join('');
    const swalClass = typeof getSwalClass === 'function' ? getSwalClass() : '';
    await Swal.fire({
      title: esc(tr('spt.title')),
      width: 'min(1200px, 96vw)',
      html: `<div class="text-left space-y-4">
          <label class="flex items-center gap-2 text-sm font-bold text-slate-700 dark:text-slate-200">
            <span class="whitespace-nowrap">${esc(tr('spt.year_label'))}</span>
            <select id="mkSptYear" class="mk-spt-input mk-spt-yearsel" ${mkActionAttrs('sptSetYear', ['$value'], 'change')}>${options}</select>
          </label>
          <div id="mkSptBody" class="space-y-4"></div>
        </div>`,
      showConfirmButton: true,
      confirmButtonText: esc(tr('btn.tutup')),
      customClass: { popup: (swalClass + ' mk-spt-popup').trim() },
      didOpen: () => renderSptBody()
    });
  }

  const api = {
    HARTA_CODES,
    UTANG_CODES,
    defaultTaxYear,
    walletHartaCode,
    walletBalancesAsOf,
    assetTaxCode,
    assetReportedValue,
    assetAcquisitionYear,
    debtBalancesAsOf,
    buildSptRows,
    sptTotals,
    csvEscapeCell,
    buildSptCsv,
    parseRupiahInput,
    buildSptPdf
  };
  root.LampiranSpt = api;
  Object.assign(root, {
    openLampiranSpt,
    sptEditRow,
    sptSetYear,
    sptReset,
    sptDownloadCsv,
    sptDownloadPdf
  });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
