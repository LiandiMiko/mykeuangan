/* supabase-api.js — exposes window.callServer over modular Supabase handlers, Core Demo Mode sandbox & boots auth */
(function (root) {
  'use strict';
  const core = root.__mkSb || {};

  function demoTodayIso() {
    if (typeof root.localToday === 'function') return root.localToday();
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  function shiftIsoMonths(basePeriod, delta) {
    const [y, m] = String(basePeriod).split('-').map(Number);
    const total = y * 12 + (m - 1) + delta;
    const ny = Math.floor(total / 12);
    const nm = ((total % 12) + 12) % 12 + 1;
    return ny + '-' + String(nm).padStart(2, '0');
  }

  function cloneVal(v) {
    return JSON.parse(JSON.stringify(v));
  }

  function createDemoSeed() {
    const today = demoTodayIso();
    const curPeriod = today.slice(0, 7);
    const wallets = [
      { id: 'demo-w-bca', name: 'BCA (m-banking)', kind: 'bank', currency: 'IDR', openingBalance: 8500000, creditLimit: null, billingDay: null, dueDay: null, sort: 1, version: 1 },
      { id: 'demo-w-gopay', name: 'GoPay', kind: 'ewallet', currency: 'IDR', openingBalance: 950000, creditLimit: null, billingDay: null, dueDay: null, sort: 2, version: 1 },
      { id: 'demo-w-cash', name: 'Tunai', kind: 'cash', currency: 'IDR', openingBalance: 450000, creditLimit: null, billingDay: null, dueDay: null, sort: 3, version: 1 },
      { id: 'demo-w-cc', name: 'Kartu Kredit BCA', kind: 'credit_card', currency: 'IDR', openingBalance: 0, creditLimit: 10000000, billingDay: 20, dueDay: 5, sort: 4, version: 1 }
    ];
    const transactions = [];
    for (let i = 11; i >= 1; i -= 1) {
      const p = shiftIsoMonths(curPeriod, -i);
      transactions.push(
        { id: `demo-tx-in-${i}`, tanggal: `${p}-01`, tipe: 'Pemasukan', kategori: 'Gaji', nominal: 9200000 + ((i % 3) * 350000), keterangan: 'Gaji Bulanan (Contoh)', walletId: 'demo-w-bca', version: 1 },
        { id: `demo-tx-out1-${i}`, tanggal: `${p}-10`, tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 1450000 + ((i % 4) * 180000), keterangan: 'Makan & Belanja Harian', walletId: 'demo-w-gopay', version: 1 },
        { id: `demo-tx-out2-${i}`, tanggal: `${p}-18`, tipe: 'Pengeluaran', kategori: 'Transport', nominal: 520000 + ((i % 3) * 90000), keterangan: 'BBM & Commuter', walletId: 'demo-w-cash', version: 1 }
      );
    }
    // Gelombang 4 demo: pola ganti oli tiap 2 bulan supaya kartu
    // rekomendasi recurring muncul dari data demo itu sendiri.
    [8, 6, 4, 2].forEach((back, idx) => {
      transactions.push({
        id: 'demo-tx-oli-' + idx, tanggal: shiftIsoMonths(curPeriod, -back) + '-10',
        tipe: 'Pengeluaran', kategori: 'Transport', nominal: 150000 + (idx % 2) * 5000,
        keterangan: 'Ganti oli motor', walletId: 'demo-w-cash', version: 1
      });
    });
    // Langkah 4 Catat Cepat demo: tiga keadaan langganan sekaligus
    // dari data demo itu sendiri — Netflix = jadwal rutin bertanda
    // langganan + bukti naik harga (65rb -> 79rb), Spotify = pola
    // yang sudah dikonfirmasi pengguna demo, YouTube Premium =
    // pola terdeteksi yang masih USULAN (belum langganan).
    [3, 2, 1].forEach((back, idx) => {
      const p = shiftIsoMonths(curPeriod, -back);
      transactions.push(
        { id: 'demo-tx-netflix-' + idx, tanggal: p + '-12', tipe: 'Pengeluaran', kategori: 'Hiburan', nominal: idx === 2 ? 79000 : 65000, keterangan: 'Netflix', walletId: 'demo-w-bca', version: 1 },
        { id: 'demo-tx-spotify-' + idx, tanggal: p + '-08', tipe: 'Pengeluaran', kategori: 'Hiburan', nominal: 54900, keterangan: 'Spotify', walletId: 'demo-w-gopay', version: 1 },
        { id: 'demo-tx-youtube-' + idx, tanggal: p + '-20', tipe: 'Pengeluaran', kategori: 'Hiburan', nominal: idx === 2 ? 69000 : 59000, keterangan: 'YouTube Premium', walletId: 'demo-w-bca', version: 1 }
      );
    });
    // Langkah 5 Catat Cepat demo: satu zakat tercatat tahun ini
    // supaya riwayat zakat panel terisi dari data demo sendiri.
    transactions.push(
      { id: 'demo-tx-zakat-1', tanggal: `${curPeriod}-01`, tipe: 'Pengeluaran', kategori: 'Zakat/Sedekah', nominal: 250000, keterangan: 'Zakat penghasilan (Contoh)', walletId: 'demo-w-bca', version: 1 }
    );
    transactions.push(
      { id: 'demo-tx-cur-1', tanggal: `${curPeriod}-01`, tipe: 'Pemasukan', kategori: 'Gaji', nominal: 10500000, keterangan: 'Gaji Bulan Ini (Demo)', walletId: 'demo-w-bca', version: 1 },
      { id: 'demo-tx-cur-2', tanggal: `${curPeriod}-02`, tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 680000, keterangan: 'Belanja Groceries Mingguan', walletId: 'demo-w-gopay', version: 1 },
      { id: 'demo-tx-cur-3', tanggal: `${curPeriod}-03`, tipe: 'Pengeluaran', kategori: 'Tagihan', nominal: 420000, keterangan: 'Listrik & Internet', walletId: 'demo-w-bca', version: 1 },
      { id: 'demo-tx-cur-4', tanggal: today, tipe: 'Pengeluaran', kategori: 'Belanja', nominal: 1250000, keterangan: 'Kebutuhan Kerja (Kartu Kredit)', walletId: 'demo-w-cc', version: 1 }
    );
    const prevP = shiftIsoMonths(curPeriod, -1);
    const budgets = [
      { id: 'demo-b-makan', kategori: 'Makanan', bulan: curPeriod, jumlah: 2000000, rolloverEnabled: false, rolloverCap: null, version: 1 },
      { id: 'demo-b-trans', kategori: 'Transport', bulan: curPeriod, jumlah: 850000, rolloverEnabled: false, rolloverCap: null, version: 1 },
      { id: 'demo-b-servis-prev', kategori: 'Servis & Darurat', bulan: prevP, jumlah: 600000, rolloverEnabled: true, rolloverCap: 1500000, version: 1 },
      { id: 'demo-b-servis-cur', kategori: 'Servis & Darurat', bulan: curPeriod, jumlah: 600000, rolloverEnabled: true, rolloverCap: 1500000, version: 1 }
    ];
    // Langkah 5 demo: haul contoh 20 hari lagi + pengingat opt-in
    // menyala supaya banner pengingat haul terlihat di demo.
    const haulDemo = new Date(today + 'T00:00:00');
    haulDemo.setDate(haulDemo.getDate() + 20);
    const haulDemoIso = haulDemo.getFullYear() + '-' + String(haulDemo.getMonth() + 1).padStart(2, '0')
      + '-' + String(haulDemo.getDate()).padStart(2, '0');
    return {
      seq: 100,
      splitReceipts: new Map(),
      transactions,
      wallets,
      // U3: top-up bulanan historis agar GoPay/Tunai demo tidak minus.
      transfers: [
        ...Array.from({ length: 11 }, (_, k) => {
          const p = shiftIsoMonths(curPeriod, -(11 - k));
          return [
            { id: 'demo-tf-gopay-' + k, tanggal: p + '-02', kind: 'transfer', fromWallet: 'demo-w-bca', toWallet: 'demo-w-gopay', nominal: 1900000, fee: 0, keterangan: 'Top-up GoPay bulanan (Contoh)' },
            { id: 'demo-tf-cash-' + k, tanggal: p + '-02', kind: 'transfer', fromWallet: 'demo-w-bca', toWallet: 'demo-w-cash', nominal: 800000, fee: 0, keterangan: 'Tarik tunai bulanan (Contoh)' }
          ];
        }).flat(),
        { id: 'demo-tf-1', tanggal: `${curPeriod}-02`, kind: 'transfer', fromWallet: 'demo-w-bca', toWallet: 'demo-w-gopay', nominal: 500000, fee: 0, keterangan: 'Top-up Saldo GoPay' },
        { id: 'demo-tf-2', tanggal: `${curPeriod}-02`, kind: 'transfer', fromWallet: 'demo-w-bca', toWallet: 'demo-w-cash', nominal: 500000, fee: 0, keterangan: 'Tarik tunai (Contoh)' }
      ],
      categories: {
        pemasukan: ['Gaji', 'Bonus', 'Usaha', 'Investasi', 'Penyesuaian Saldo', 'Lainnya'],
        pengeluaran: ['Makanan', 'Transport', 'Tagihan', 'Belanja', 'Servis & Darurat', 'Hiburan', 'Zakat/Sedekah', 'Penyesuaian Saldo', 'Lainnya']
      },
      entities: { UtangApp: [], UtangPerson: [], Piutang: [] },
      // Langkah 5 demo: emas tercatat 10 gram supaya komponen
      // emas zakat maal terisi dari data (dinilai harga manual
      // pengaturan demo, bukan harga pasar).
      assets: [
        { id: 'demo-asset-emas', name: 'Emas (Contoh)', type: 'emas', symbol: 'XAU', quantity: 10, buyPrice: 1200000, value: 14000000, version: 1 }
      ],
      budgets,
      goals: [],
      assetHistory: [],
      goalHistory: [],
      snapshots: [],
      recurring: [
        { id: 'demo-rec-netflix', tipe: 'Pengeluaran', kategori: 'Hiburan', nominal: 79000, keterangan: 'Netflix', dayOfMonth: 12, frequency: 'monthly', intervalCount: 1, isSubscription: true, anchorDate: '', endsOn: '', skippedDates: [], lastRun: '', active: 'true', version: 1 }
      ],
      debtDueDates: {},
      // Langkah 4: Spotify sudah dikonfirmasi pengguna demo;
      // YouTube Premium sengaja belum (tampil sebagai usulan).
      subscriptionTracker: {
        confirmed: [
          { id: 'demo-sub-spotify', key: 'pengeluaran|hiburan|spotify|IDR', name: 'Spotify', keterangan: 'Spotify', kategori: 'Hiburan', nominal: 54900, prevNominal: null, currency: 'IDR', frequency: 'monthly', intervalCount: 1, walletId: 'demo-w-gopay', lastDate: shiftIsoMonths(curPeriod, -1) + '-08', occurrences: 3 }
        ],
        dismissed: []
      },
      // Langkah 2 Catat Cepat: contoh template demo — satu nominal
      // tetap (1 ketuk langsung catat) + satu nominal kosong
      // (ketuk membuka form terisi). Hidup di memori sesi demo.
      quickTemplates: [
        { id: 'demo-tpl-kopi', label: 'Kopi pagi', tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 25000, keterangan: 'Kopi pagi', walletId: 'demo-w-gopay', pinned: true },
        { id: 'demo-tpl-bensin', label: 'Bensin', tipe: 'Pengeluaran', kategori: 'Transport', nominal: null, keterangan: 'Bensin motor', walletId: 'demo-w-cash', pinned: false }
      ],
      // Langkah 3 Catat Cepat: contoh aturan demo (satu aktif, satu
      // nonaktif supaya keadaan nonaktif terlihat). State sesi demo.
      categoryRules: [
        { id: 'demo-rule-spbu', keyword: 'SPBU', kategori: 'Transport', tipe: 'Pengeluaran', walletId: 'demo-w-cash', active: true },
        { id: 'demo-rule-kopi', keyword: 'kopi', kategori: 'Makanan', tipe: 'Pengeluaran', walletId: '', active: false }
      ],
      // Langkah 5 Catat Cepat demo: pengaturan zakat contoh —
      // harga emas SENGAJA kosong supaya panel mengambil harga
      // otomatis CoinGecko seperti akun asli (gagal ambil =
      // label jujur + isi manual, demo tetap aman). Maal dari
      // saldo dompet + emas 10 gram + piutang - utang.
      zakatSettings: {
        goldPricePerGram: null,
        silverPricePerGram: null,
        incomeMode: 'gross',
        basicNeeds: 4000000,
        haulDate: haulDemoIso,
        haulReminder: true,
        maal: {
          includeWallets: true, includeAssets: true,
          extraGoldGrams: 0, silverGrams: 0,
          receivables: 2000000, dueDebts: 1000000
        }
      },
      // Langkah 6 Catat Cepat demo: contoh pengingat menyala
      // sebagian (ringkasan + tagihan + haul Telegram mengikuti
      // opt-in haul demo langkah 5; nudge mati) supaya panel
      // Pengaturan terisi. Di akun asli bawaan MATI semua dan
      // pengguna menyalakan sendiri. Demo tidak mengirim apa
      // pun ke Telegram sungguhan — uji kirim disimulasikan.
      reminderSettings: {
        weeklySummary: true,
        billReminder: true,
        gentleNudge: false,
        haulTelegram: true,
        hourWib: 19,
        lang: 'id'
      },
      receiptAttachments: [],
      currentPeriod: curPeriod,
      primaryBankWalletId: 'demo-w-bca',
      currencyRates: {},
      payrollDay: 1
    };
  }

  let demoState = null;
  function ensureDemoState() {
    if (!demoState) demoState = createDemoSeed();
    return demoState;
  }

  function demoFeatureLockedError() {
    const en = typeof localStorage !== 'undefined' && localStorage.getItem('lang') === 'en';
    const err = new Error(en ? 'Demo limit' : 'Fitur demo terbatas');
    err.userMessage = en
      ? 'This feature unlocks for free once you create an account.'
      : 'Fitur ini hanya tersedia untuk akun terdaftar (gratis).';
    return err;
  }

  function formatDemoPayload() {
    const s = ensureDemoState();
    return cloneVal({
      transactions: s.transactions,
      wallets: s.wallets,
      transfers: s.transfers,
      categories: s.categories,
      entities: s.entities,
      assets: s.assets,
      budgets: s.budgets,
      goals: s.goals,
      assetHistory: s.assetHistory,
      goalHistory: s.goalHistory,
      snapshots: s.snapshots,
      recurring: s.recurring,
      debtDueDates: s.debtDueDates,
      quickTemplates: s.quickTemplates || [],
      categoryRules: s.categoryRules || [],
      categoryIcons: s.categoryIcons || { pengeluaran: {}, pemasukan: {} },
      goalGoldGrams: s.goalGoldGrams || {},
      creditWalletMeta: s.creditWalletMeta || {},
      shoppingPlans: s.shoppingPlans || {},
      arisanGroups: s.arisanGroups || {},
      subscriptionTracker: s.subscriptionTracker || { confirmed: [], dismissed: [] },
      zakatSettings: s.zakatSettings || null,
      reminderSettings: s.reminderSettings || null,
      telegramPrivatePanel: s.telegramPrivatePanel === true,
      receiptAttachments: s.receiptAttachments || [],
      currentPeriod: s.currentPeriod,
      primaryBankWalletId: s.primaryBankWalletId,
      currencyRates: s.currencyRates || {},
      payrollDay: s.payrollDay
    });
  }

  function demoWalletCurrency(s, walletId) {
    const w = s.wallets.find((x) => String(x.id) === String(walletId));
    return String((w && w.currency) || 'IDR').toUpperCase();
  }

  const demoHandlers = {
    getInitialData: () => formatDemoPayload(),
    api_addTransaction: (d) => {
      const s = ensureDemoState();
      const id = 'demo-tx-' + (++s.seq);
      const tx = {
        id,
        tanggal: String((d && d.tanggal) || demoTodayIso()).slice(0, 10),
        tipe: d.tipe === 'Pemasukan' ? 'Pemasukan' : 'Pengeluaran',
        kategori: String(d.kategori || 'Lainnya').trim(),
        nominal: Number(d.nominal) || 0,
        keterangan: String(d.keterangan || '').trim(),
        walletId: d.walletId || (s.wallets[0] && s.wallets[0].id) || '',
        currency: demoWalletCurrency(s, d.walletId || (s.wallets[0] && s.wallets[0].id)),
        ...(d.splitGroupId ? { splitGroupId: d.splitGroupId } : {}),
        version: 1
      };
      s.transactions.push(tx);
      return cloneVal({ transaction: tx, transactions: s.transactions, currentPeriod: s.currentPeriod });
    },
    api_addSplitTransaction: (d) => {
      const s = ensureDemoState();
      const money = (v) => {
        const m = /^([0-9]{1,12})(?:[.]([0-9]{1,2}))?$/.exec(String(v));
        return m ? Number(m[1]) * 100 + Number((m[2] || '').padEnd(2, '0')) : 0;
      };
      if (!d || typeof d.splitGroupId !== 'string' || !Array.isArray(d.rows) || d.rows.length < 2 || d.rows.length > 50 ||
          !['Pemasukan', 'Pengeluaran'].includes(d.tipe) || !/^\d{4}-\d{2}-\d{2}$/.test(d.tanggal) ||
          d.rows.some((row) => !row || typeof row.kategori !== 'string' || !row.kategori.trim() || !money(row.nominal)) ||
          d.rows.reduce((sum, row) => sum + money(row.nominal), 0) !== money(d.totalNominal)) {
        throw new Error('Data split kategori tidak valid.');
      }
      const fingerprint = JSON.stringify(d);
      const prior = s.splitReceipts.get(d.splitGroupId);
      if (prior) {
        if (prior.fingerprint !== fingerprint) throw new Error('Kunci split kategori sudah digunakan untuk data yang berbeda.');
        return cloneVal({ addedTransactions: s.transactions.filter((tx) => prior.ids.includes(tx.id)) });
      }
      const walletId = d.walletId || (s.wallets[0] && s.wallets[0].id);
      if (!s.wallets.some((w) => w.id === walletId)) throw new Error('Dompet tidak ditemukan.');
      const addedTransactions = d.rows.map((row) => ({
        id: 'demo-tx-' + (++s.seq), tanggal: d.tanggal, tipe: d.tipe, kategori: row.kategori.trim(),
        nominal: Number(row.nominal), keterangan: String(row.keterangan || ''), walletId,
        currency: demoWalletCurrency(s, walletId),
        splitGroupId: d.splitGroupId, version: 1
      }));
      s.transactions.push(...addedTransactions);
      s.splitReceipts.set(d.splitGroupId, { fingerprint, ids: addedTransactions.map((tx) => tx.id) });
      return cloneVal({ addedTransactions });
    },
    api_updateTransaction: (id, d) => {
      const s = ensureDemoState();
      const idx = s.transactions.findIndex((t) => String(t.id) === String(id));
      if (idx >= 0) {
        s.transactions[idx] = Object.assign({}, s.transactions[idx], {
          tanggal: String(d.tanggal || s.transactions[idx].tanggal).slice(0, 10),
          tipe: d.tipe || s.transactions[idx].tipe,
          kategori: d.kategori || s.transactions[idx].kategori,
          nominal: Number(d.nominal) || s.transactions[idx].nominal,
          keterangan: String(d.keterangan ?? s.transactions[idx].keterangan),
          walletId: d.walletId || s.transactions[idx].walletId,
          currency: demoWalletCurrency(s, d.walletId || s.transactions[idx].walletId),
          version: (Number(s.transactions[idx].version) || 1) + 1
        });
      }
      return cloneVal({ transactions: s.transactions });
    },
    api_deleteTransaction: (id) => {
      const s = ensureDemoState();
      s.transactions = s.transactions.filter((t) => String(t.id) !== String(id));
      s.receiptAttachments = (s.receiptAttachments || []).filter((a) => String(a.transactionId) !== String(id));
      return cloneVal({ transactions: s.transactions, receiptAttachments: s.receiptAttachments });
    },
    // Gelombang 2 demo: foto struk hidup di memori sesi demo saja
    // (dataUrl), tidak pernah ke server.
    api_uploadReceiptAttachment: (d) => {
      const s = ensureDemoState();
      s.receiptAttachments = s.receiptAttachments || [];
      const existing = s.receiptAttachments.find((a) => a.id === d.attachmentId);
      if (existing) return cloneVal({ receiptAttachment: existing });
      if (s.receiptAttachments.filter((a) => String(a.transactionId) === String(d.transactionId)).length >= 3) {
        throw new Error('Maksimal 3 foto struk per transaksi.');
      }
      const att = {
        id: d.attachmentId, transactionId: String(d.transactionId), storagePath: '',
        mimeType: 'image/jpeg', sizeBytes: Math.floor(String(d.dataUrl || '').length * 3 / 4),
        width: Number(d.width) || 0, height: Number(d.height) || 0, dataUrl: String(d.dataUrl || '')
      };
      s.receiptAttachments.push(att);
      return cloneVal({ receiptAttachment: att });
    },
    api_deleteReceiptAttachment: (id) => {
      const s = ensureDemoState();
      s.receiptAttachments = (s.receiptAttachments || []).filter((a) => String(a.id) !== String(id));
      return { deletedReceiptAttachmentId: String(id) };
    },
    api_getReceiptSignedUrl: () => ({ signedUrl: '', expiresInSeconds: 600 }),
    api_addWallet: (d) => {
      const s = ensureDemoState();
      const currency = String(d.currency || 'IDR').trim().toUpperCase();
      if (!['IDR', 'USD', 'SGD', 'EUR', 'GBP', 'AUD', 'JPY', 'MYR', 'CNY', 'USDT', 'USDC'].includes(currency)) {
        throw new Error('Mata uang dompet tidak didukung.');
      }
      s.wallets.push({
        id: 'demo-w-' + (++s.seq),
        name: String(d.name || 'Dompet Baru').trim(),
        kind: String(d.kind || 'bank'),
        currency,
        openingBalance: Number(d.openingBalance) || 0,
        creditLimit: d.creditLimit ?? null,
        billingDay: d.billingDay ?? null,
        dueDay: d.dueDay ?? null,
        sort: s.wallets.length + 1,
        version: 1
      });
      return cloneVal({ wallets: s.wallets });
    },
    api_updateWallet: (id, d) => {
      const s = ensureDemoState();
      const w = s.wallets.find((x) => String(x.id) === String(id));
      if (w && d.currency !== undefined && d.currency !== null &&
          String(d.currency).trim().toUpperCase() !== String(w.currency || 'IDR').toUpperCase()) {
        throw new Error('Mata uang dompet tidak bisa diubah setelah dompet dibuat. Buat dompet baru dengan mata uang yang benar, lalu transfer saldonya.');
      }
      if (w) {
        if (d.name !== undefined) w.name = String(d.name).trim();
        if (d.kind !== undefined) w.kind = String(d.kind);
        if (d.openingBalance !== undefined) w.openingBalance = Number(d.openingBalance) || 0;
        if (d.creditLimit !== undefined) w.creditLimit = d.creditLimit;
        if (d.billingDay !== undefined) w.billingDay = d.billingDay;
        if (d.dueDay !== undefined) w.dueDay = d.dueDay;
        w.version = (Number(w.version) || 1) + 1;
      }
      return cloneVal({ wallets: s.wallets });
    },
    api_deleteWallet: (id) => {
      const s = ensureDemoState();
      if (s.wallets.length < 2) throw new Error('Minimal sisakan 1 dompet.');
      const deletedWallet = s.wallets.find((w) => String(w.id) === String(id));
      const fallback = s.wallets.find((w) => String(w.id) !== String(id) &&
        String(w.currency || 'IDR').toUpperCase() === String((deletedWallet && deletedWallet.currency) || 'IDR').toUpperCase())
        || s.wallets.find((w) => String(w.id) !== String(id)) || {};
      const fallbackId = fallback.id || '';
      if (deletedWallet && s.transactions.some((t) => String(t.walletId) === String(id)) &&
          String(fallback.currency || 'IDR').toUpperCase() !== String(deletedWallet.currency || 'IDR').toUpperCase()) {
        throw new Error('Dompet ini punya transaksi ' + String(deletedWallet.currency || 'IDR') + ' dan tidak ada dompet pengganti semata uang. Buat dompet ' + String(deletedWallet.currency || 'IDR') + ' lain dulu sebelum menghapus.');
      }
      s.wallets = s.wallets.filter((w) => String(w.id) !== String(id));
      s.transactions.forEach((t) => { if (String(t.walletId) === String(id)) t.walletId = fallbackId; });
      if (s.primaryBankWalletId === id) s.primaryBankWalletId = '';
      return cloneVal({ wallets: s.wallets, transactions: s.transactions, transfers: s.transfers });
    },
    api_savePrimaryBankWallet: (id) => {
      const s = ensureDemoState();
      s.primaryBankWalletId = String(id || '');
      return { primaryBankWalletId: s.primaryBankWalletId };
    },
    api_addTransfer: (d) => {
      const s = ensureDemoState();
      const fromCurrency = demoWalletCurrency(s, d.fromWallet);
      const toCurrency = d.toWallet ? demoWalletCurrency(s, d.toWallet) : fromCurrency;
      const cross = Boolean(d.toWallet) && fromCurrency !== toCurrency;
      const nominal = Number(d.nominal) || 0;
      const toNominal = cross ? Number(d.toNominal) : null;
      if (cross && (!Number.isFinite(toNominal) || toNominal <= 0)) {
        throw new Error('Transfer beda mata uang wajib mengisi nominal yang masuk ke dompet tujuan (' + toCurrency + ').');
      }
      s.transfers.push({
        id: 'demo-tf-' + (++s.seq),
        tanggal: String(d.tanggal || demoTodayIso()).slice(0, 10),
        kind: d.kind || 'transfer',
        fromWallet: d.fromWallet,
        toWallet: d.toWallet || '',
        nominal,
        fee: Number(d.fee) || 0,
        keterangan: String(d.keterangan || '').trim(),
        toNominal: cross ? toNominal : null,
        fromCurrency, toCurrency,
        exchangeRate: cross && nominal > 0 ? toNominal / nominal : null
      });
      return cloneVal({ wallets: s.wallets, transfers: s.transfers });
    },
    api_saveCurrencyRates: (rates) => {
      const s = ensureDemoState();
      const coreApi = root.FinanceAnalysisCore;
      s.currencyRates = coreApi && typeof coreApi.normalizeManualRates === 'function'
        ? coreApi.normalizeManualRates(rates) : {};
      return cloneVal({ currencyRates: s.currencyRates });
    },
    api_deleteTransfer: (id) => {
      const s = ensureDemoState();
      s.transfers = s.transfers.filter((x) => String(x.id) !== String(id));
      return cloneVal({ wallets: s.wallets, transfers: s.transfers });
    },
    api_saveBudget: (kategori, bulan, jumlah, _expected, _base, opts) => {
      const s = ensureDemoState();
      const kat = String(kategori || '').trim();
      const ym = String(bulan || '').slice(0, 7);
      const existing = s.budgets.find((b) => String(b.kategori).toLowerCase() === kat.toLowerCase() && String(b.bulan).slice(0, 7) === ym);
      const patchOpts = (opts && typeof opts === 'object') ? opts : {};
      if (existing) {
        existing.jumlah = Number(jumlah) || 0;
        if ('rolloverEnabled' in patchOpts) existing.rolloverEnabled = Boolean(patchOpts.rolloverEnabled);
        if ('rolloverCap' in patchOpts) existing.rolloverCap = patchOpts.rolloverCap ?? null;
        existing.version = (Number(existing.version) || 1) + 1;
      } else {
        s.budgets.push({
          id: 'demo-b-' + (++s.seq),
          kategori: kat,
          bulan: ym,
          jumlah: Number(jumlah) || 0,
          rolloverEnabled: Boolean(patchOpts.rolloverEnabled),
          rolloverCap: patchOpts.rolloverCap ?? null,
          version: 1
        });
      }
      return cloneVal({ budgets: s.budgets });
    },
    api_deleteBudget: (id) => {
      const s = ensureDemoState();
      s.budgets = s.budgets.filter((b) => String(b.id) !== String(id));
      return cloneVal({ budgets: s.budgets });
    },
    api_copyBudget: (fromBulan, toBulan) => {
      const s = ensureDemoState();
      const have = new Set(s.budgets.filter((b) => b.bulan === toBulan).map((b) => b.kategori.toLowerCase()));
      s.budgets
        .filter((b) => b.bulan === fromBulan && !have.has(b.kategori.toLowerCase()))
        .forEach((b) => s.budgets.push(Object.assign({}, b, { id: 'demo-b-' + (++s.seq), bulan: toBulan, version: 1 })));
      return cloneVal({ budgets: s.budgets });
    },
    api_savePeriod: (p) => {
      const s = ensureDemoState();
      s.currentPeriod = String(p || s.currentPeriod).slice(0, 7);
      return { currentPeriod: s.currentPeriod };
    },
    api_savePayrollDay: (d) => {
      const s = ensureDemoState();
      s.payrollDay = Math.max(1, Math.min(28, Math.trunc(Number(d) || 1)));
      return { payrollDay: s.payrollDay };
    },
    // Langkah 2 Catat Cepat demo: template hidup di state sesi.
    api_saveQuickTemplates: (list) => {
      const s = ensureDemoState();
      const fp = root.FinancePro;
      if (!fp || typeof fp.normalizeQuickTemplates !== 'function') {
        throw new Error('Modul template belum siap. Muat ulang aplikasi.');
      }
      const { templates, errors } = fp.normalizeQuickTemplates(list, { strict: true });
      if (errors.length) throw new Error(errors.slice(0, 3).join(' '));
      s.quickTemplates = templates;
      return cloneVal({ quickTemplates: s.quickTemplates });
    },
    // Langkah 3 Catat Cepat demo: aturan hidup di state sesi.
    api_saveCategoryRules: (list) => {
      const s = ensureDemoState();
      const fp = root.FinancePro;
      if (!fp || typeof fp.normalizeCategoryRules !== 'function') {
        throw new Error('Modul aturan kategori belum siap. Muat ulang aplikasi.');
      }
      const { rules, errors } = fp.normalizeCategoryRules(list, { strict: true });
      if (errors.length) throw new Error(errors.slice(0, 3).join(' '));
      s.categoryRules = rules;
      return cloneVal({ categoryRules: s.categoryRules });
    },
    // Gelombang 2 v3.28 demo: ikon/emoji kategori hidup di state sesi.
    api_saveCategoryIcons: (map) => {
      const s = ensureDemoState();
      const fp = root.FinancePro;
      if (!fp || typeof fp.normalizeCategoryIcons !== 'function') {
        throw new Error('Modul ikon kategori belum siap. Muat ulang aplikasi.');
      }
      const { icons, errors } = fp.normalizeCategoryIcons(map, { strict: true });
      if (errors.length) throw new Error(errors.slice(0, 3).join(' '));
      s.categoryIcons = icons;
      return cloneVal({ categoryIcons: s.categoryIcons });
    },
    // v3.40 demo: cermin api_getGoalGoldGrams (baca peta sesi).
    api_getGoalGoldGrams: () => cloneVal({ goalGoldGrams: ensureDemoState().goalGoldGrams || {} }),
    // v3.29 demo: gram per target emas hidup di state sesi — patch
    // diterapkan di atas peta sesi, cermin api_saveGoalGoldGrams asli.
    api_saveGoalGoldGrams: (patch) => {
      const s = ensureDemoState();
      const fp = root.FinancePro;
      if (!fp || typeof fp.normalizeGoalGoldPatch !== 'function') {
        throw new Error('Modul target emas belum siap. Muat ulang aplikasi.');
      }
      const { patches, errors } = fp.normalizeGoalGoldPatch(patch);
      if (errors.length) throw new Error(errors.slice(0, 3).join(' '));
      const next = fp.pruneGoalGoldMap(fp.applyGoalGoldPatches(s.goalGoldGrams || {}, patches), (s.goals || []).map((g) => String(g.id)));
      const { map: clean, errors: mapErrors } = fp.normalizeGoalGoldGrams(next, { strict: true });
      if (mapErrors.length) throw new Error(mapErrors.slice(0, 3).join(' '));
      s.goalGoldGrams = clean;
      return cloneVal({ goalGoldGrams: s.goalGoldGrams });
    },
    // v3.40 demo: cermin api_saveCreditWalletMeta / api_saveArisanGroups
    // asli — patch di atas peta sesi, validasi strict yang sama, termasuk
    // patch restore tambah-saja (G4-L2).
    api_saveCreditWalletMeta: (patch) => {
      const s = ensureDemoState();
      const fp = root.FinancePro;
      if (!fp || typeof fp.normalizeCreditMetaPatch !== 'function' || typeof fp.skippedCreditMetaPatches !== 'function') {
        throw new Error('Modul dompet kredit belum siap. Muat ulang aplikasi.');
      }
      const { patches, errors } = fp.normalizeCreditMetaPatch(patch);
      if (errors.length) throw new Error(errors.slice(0, 3).join(' '));
      const current = fp.readSettingMapForWrite(JSON.stringify(s.creditWalletMeta || {}), fp.normalizeCreditWalletMeta);
      const skippedWalletIds = fp.skippedCreditMetaPatches(current, patches);
      if (skippedWalletIds.length === patches.length) return cloneVal({ creditWalletMeta: current, skippedWalletIds });
      const next = fp.pruneGoalGoldMap(fp.applyCreditMetaPatches(current, patches), (s.wallets || []).map((w) => String(w.id)));
      const { map: clean, errors: mapErrors } = fp.normalizeCreditWalletMeta(next, { strict: true });
      if (mapErrors.length) throw new Error(mapErrors.slice(0, 3).join(' '));
      s.creditWalletMeta = clean;
      return cloneVal({ creditWalletMeta: s.creditWalletMeta, skippedWalletIds });
    },
    api_saveShoppingPlans: (patch) => {
      const s = ensureDemoState();
      const fp = root.FinancePro;
      if (!fp || typeof fp.normalizeShoppingPatch !== 'function') {
        throw new Error('Modul belanja belum siap. Muat ulang aplikasi.');
      }
      const { patches, errors } = fp.normalizeShoppingPatch(patch);
      if (errors.length) throw new Error(errors.slice(0, 3).join(' '));
      const current = fp.readSettingMapForWrite(JSON.stringify(s.shoppingPlans || {}), fp.normalizeShoppingPlans);
      let merged;
      try {
        merged = fp.applyShoppingPatches(current, patches);
      } catch (e) {
        if (e && e.code === 'MK_SHOPPING_CONFLICT') e.shoppingPlans = cloneVal(current);
        throw e;
      }
      const { map: clean, errors: mapErrors } = fp.normalizeShoppingPlans(merged, { strict: true });
      if (mapErrors.length) throw new Error(mapErrors.slice(0, 3).join(' '));
      s.shoppingPlans = clean;
      return cloneVal({ shoppingPlans: s.shoppingPlans });
    },
    api_saveArisanGroups: (patch) => {
      const s = ensureDemoState();
      const fp = root.FinancePro;
      if (!fp || typeof fp.normalizeArisanPatch !== 'function') {
        throw new Error('Modul arisan belum siap. Muat ulang aplikasi.');
      }
      const { patches, errors } = fp.normalizeArisanPatch(patch);
      if (errors.length) throw new Error(errors.slice(0, 3).join(' '));
      const current = fp.readSettingMapForWrite(JSON.stringify(s.arisanGroups || {}), fp.normalizeArisanGroups);
      let merged;
      try {
        merged = fp.applyArisanPatches(current, patches);
      } catch (e) {
        if (e && e.code === 'MK_ARISAN_CONFLICT') e.arisanGroups = cloneVal(current);
        throw e;
      }
      const { map: clean, errors: mapErrors } = fp.normalizeArisanGroups(merged, { strict: true });
      if (mapErrors.length) throw new Error(mapErrors.slice(0, 3).join(' '));
      s.arisanGroups = clean;
      return cloneVal({ arisanGroups: s.arisanGroups });
    },
    // Langkah 4 Catat Cepat demo: penanda langganan hidup di
    // state sesi (konfirmasi/tolak usulan tidak membuat jadwal).
    api_saveSubscriptionTracker: (tracker) => {
      const s = ensureDemoState();
      const fp = root.FinancePro;
      if (!fp || typeof fp.normalizeSubscriptionTracker !== 'function') {
        throw new Error('Modul langganan belum siap. Muat ulang aplikasi.');
      }
      const { tracker: clean, errors } = fp.normalizeSubscriptionTracker(tracker, { strict: true });
      if (errors.length) throw new Error(errors.slice(0, 3).join(' '));
      s.subscriptionTracker = clean;
      return cloneVal({ subscriptionTracker: s.subscriptionTracker });
    },
    // Langkah 5 Catat Cepat demo: pengaturan zakat hidup di
    // state sesi (harga emas manual contoh bisa diubah).
    api_saveZakatSettings: (settings) => {
      const s = ensureDemoState();
      const fp = root.FinancePro;
      if (!fp || typeof fp.normalizeZakatSettings !== 'function') {
        throw new Error('Modul zakat belum siap. Muat ulang aplikasi.');
      }
      const { settings: clean, errors } = fp.normalizeZakatSettings(settings, { strict: true });
      if (errors.length) throw new Error(errors.slice(0, 3).join(' '));
      s.zakatSettings = clean;
      return cloneVal({ zakatSettings: s.zakatSettings });
    },
    // Langkah 6 demo: pengingat hidup di state sesi; uji kirim
    // DISIMULASIKAN jujur (tidak ada pesan Telegram sungguhan).
    api_saveReminderSettings: (settings) => {
      const s = ensureDemoState();
      const fp = root.FinancePro;
      if (!fp || typeof fp.normalizeReminderSettings !== 'function') {
        throw new Error('Modul pengingat belum siap. Muat ulang aplikasi.');
      }
      const { settings: clean, errors } = fp.normalizeReminderSettings(settings, { strict: true });
      if (errors.length) throw new Error(errors.slice(0, 3).join(' '));
      s.reminderSettings = clean;
      return cloneVal({ reminderSettings: s.reminderSettings });
    },
    api_saveLangSetting: (lang) => {
      if (lang !== 'id' && lang !== 'en') throw new Error('Bahasa tidak valid.');
      return { lang };
    },
    api_saveTelegramPrivatePanel: (on) => {
      if (on !== true && on !== false) throw new Error('Nilai mode privat Telegram tidak valid.');
      const s = ensureDemoState();
      s.telegramPrivatePanel = on;
      return cloneVal({ telegramPrivatePanel: on });
    },
    api_testTelegramReminder: () => ({ success: true, simulated: true }),
    api_addCategory: (tipe, name) => {
      const s = ensureDemoState();
      const list = tipe === 'pemasukan' ? s.categories.pemasukan : s.categories.pengeluaran;
      const clean = String(name || '').trim();
      if (clean && !list.some((c) => c.toLowerCase() === clean.toLowerCase())) list.push(clean);
      return cloneVal({ categories: s.categories });
    },
    api_deleteCategory: (tipe, name) => {
      const s = ensureDemoState();
      const key = tipe === 'pemasukan' ? 'pemasukan' : 'pengeluaran';
      s.categories[key] = s.categories[key].filter((c) => c !== name);
      return cloneVal({ categories: s.categories });
    },
    // Gelombang 4 demo: jadwal rutin hidup di memori sesi demo.
    api_saveRecurring: (d) => {
      const s = ensureDemoState();
      const item = {
        id: (d && d.id) || ('demo-rec-' + (++s.seq)),
        tipe: d.tipe, kategori: d.kategori, nominal: Number(d.nominal) || 0,
        keterangan: d.keterangan || '', dayOfMonth: Number(d.dayOfMonth) || 1,
        frequency: d.frequency || 'monthly', isSubscription: Boolean(d.isSubscription),
        anchorDate: d.anchorDate || '', intervalCount: Math.max(1, Math.min(12, Number(d.intervalCount) || 1)),
        endsOn: d.endsOn || '', skippedDates: Array.isArray(d.skippedDates) ? d.skippedDates.slice() : [],
        lastRun: '', active: String(d.active !== false), version: 1
      };
      const idx = s.recurring.findIndex((r) => String(r.id) === String(item.id));
      if (idx >= 0) { item.lastRun = s.recurring[idx].lastRun || ''; s.recurring[idx] = item; }
      else s.recurring.push(item);
      return cloneVal({ recurring: s.recurring });
    },
    api_toggleRecurring: (id, active) => {
      const s = ensureDemoState();
      s.recurring.forEach((r) => { if (String(r.id) === String(id)) r.active = String(Boolean(active)); });
      return cloneVal({ recurring: s.recurring });
    },
    api_deleteRecurring: (id) => {
      const s = ensureDemoState();
      s.recurring = s.recurring.filter((r) => String(r.id) !== String(id));
      return cloneVal({ recurring: s.recurring });
    },
    api_skipRecurringOccurrence: (id, occurrenceDate, skip) => {
      const s = ensureDemoState();
      s.recurring.forEach((r) => {
        if (String(r.id) !== String(id)) return;
        const cur = Array.isArray(r.skippedDates) ? r.skippedDates : [];
        r.skippedDates = skip === false
          ? cur.filter((d) => d !== occurrenceDate)
          : Array.from(new Set(cur.concat(occurrenceDate))).sort();
      });
      return cloneVal({ recurring: s.recurring });
    },
    api_postRecurringOccurrence: (id, occurrenceDate, postDate, walletId) => {
      const s = ensureDemoState();
      const rec = s.recurring.find((r) => String(r.id) === String(id));
      if (!rec) throw new Error('Jadwal rutin tidak ditemukan.');
      const tx = {
        id: 'demo-tx-' + (++s.seq), tanggal: postDate, tipe: rec.tipe,
        kategori: rec.kategori, nominal: rec.nominal,
        keterangan: (rec.keterangan ? rec.keterangan + ' ' : '') + '(rutin)',
        walletId: walletId || 'demo-w-bca',
        currency: demoWalletCurrency(s, walletId || 'demo-w-bca'), version: 1
      };
      s.transactions.push(tx);
      rec.lastRun = occurrenceDate;
      return cloneVal({ transaction: tx, created: true, recurringPostStatus: 'recorded', recurring: s.recurring, transactions: s.transactions });
    },
    // Audit 10 Des 2026 Kritis 4 (E2E): reimburse/split-bill di demo
    // memanggil api_addEntity — tanpa handler ini form inti demo
    // gagal "Fitur demo terbatas". Cermin validasi api_addEntity asli.
    api_addEntity: (group, name) => {
      const s = ensureDemoState();
      const grp = String(group || '').trim();
      const clean = String(name || '').trim();
      if (!['UtangApp', 'UtangPerson', 'Piutang'].includes(grp)) throw new Error('Grup entitas tidak valid.');
      if (!clean || clean.length > 80) throw new Error('Nama entitas wajib diisi maksimal 80 karakter.');
      s.entities[grp] = Array.isArray(s.entities[grp]) ? s.entities[grp] : [];
      if (!s.entities[grp].some((e) => String(e).toLocaleLowerCase() === clean.toLocaleLowerCase())) {
        s.entities[grp].push(clean);
      }
      return cloneVal({ entities: s.entities });
    },
    // Restore backup di demo: terapkan payload RPC ke state demo
    // (memori sesi saja, tidak ke server). Dompet dipetakan by name
    // seperti restore asli; transaksi tanpa dompet terpetakan
    // ditolak di plan UI sebelum sampai sini.
    api_restoreBackup: (payload) => {
      const s = ensureDemoState();
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        throw new Error('Payload restore tidak valid.');
      }
      if (payload.schemaVersion !== undefined && payload.schemaVersion !== 2) {
        throw new Error('Versi skema restore tidak didukung.');
      }
      const walletIdByName = new Map(s.wallets.map((w) => [String(w.name).toLocaleLowerCase(), w.id]));
      (Array.isArray(payload.wallets) ? payload.wallets : []).forEach((w) => {
        const name = String((w && w.name) || '').trim();
        if (!name || walletIdByName.has(name.toLocaleLowerCase())) return;
        const id = 'demo-w-' + (++s.seq);
        s.wallets.push({
          id, name, kind: w.kind || 'cash', currency: w.currency || 'IDR',
          openingBalance: Number(w.openingBalance) || 0,
          creditLimit: w.creditLimit ?? null, billingDay: w.billingDay ?? null, dueDay: w.dueDay ?? null,
          sort: s.wallets.length + 1, version: 1
        });
        walletIdByName.set(name.toLocaleLowerCase(), id);
      });
      (Array.isArray(payload.categories) ? payload.categories : []).forEach((c) => {
        const tipe = c && c.tipe === 'pemasukan' ? 'pemasukan' : 'pengeluaran';
        const name = String((c && c.name) || '').trim();
        if (name && !s.categories[tipe].includes(name)) s.categories[tipe].push(name);
      });
      (Array.isArray(payload.entities) ? payload.entities : []).forEach((e) => {
        const grp = String((e && e.grp) || '');
        const name = String((e && e.name) || '').trim();
        if (!['UtangApp', 'UtangPerson', 'Piutang'].includes(grp) || !name) return;
        s.entities[grp] = Array.isArray(s.entities[grp]) ? s.entities[grp] : [];
        if (!s.entities[grp].some((x) => String(x).toLocaleLowerCase() === name.toLocaleLowerCase())) {
          s.entities[grp].push(name);
        }
      });
      (Array.isArray(payload.transactions) ? payload.transactions : []).forEach((t) => {
        const walletId = walletIdByName.get(String((t && t.walletName) || '').toLocaleLowerCase())
          || (s.wallets[0] && s.wallets[0].id) || '';
        s.transactions.push({
          id: 'demo-tx-' + (++s.seq),
          tanggal: String((t && t.tanggal) || demoTodayIso()).slice(0, 10),
          tipe: t && t.tipe === 'Pemasukan' ? 'Pemasukan' : 'Pengeluaran',
          kategori: String((t && t.kategori) || 'Lainnya'),
          nominal: Number(t && t.nominal) || 0,
          keterangan: String((t && t.keterangan) || ''),
          walletId,
          currency: demoWalletCurrency(s, walletId),
          version: 1
        });
      });
      (Array.isArray(payload.transfers) ? payload.transfers : []).forEach((x) => {
        s.transfers.push({
          id: 'demo-tf-' + (++s.seq),
          tanggal: String((x && x.tanggal) || demoTodayIso()).slice(0, 10),
          kind: (x && x.kind) || 'transfer',
          fromWallet: walletIdByName.get(String((x && x.fromWalletName) || '').toLocaleLowerCase()) || null,
          toWallet: walletIdByName.get(String((x && x.toWalletName) || '').toLocaleLowerCase()) || null,
          nominal: Number(x && x.nominal) || 0,
          fee: Number(x && x.fee) || 0,
          keterangan: String((x && x.keterangan) || '')
        });
      });
      (Array.isArray(payload.budgets) ? payload.budgets : []).forEach((b) => {
        s.budgets.push({
          id: 'demo-b-' + (++s.seq), kategori: String((b && b.kategori) || 'Lainnya'),
          bulan: String((b && b.bulan) || s.currentPeriod), jumlah: Number(b && b.jumlah) || 0,
          rolloverEnabled: !!(b && b.rolloverEnabled), rolloverCap: (b && b.rolloverCap) ?? null, version: 1
        });
      });
      (Array.isArray(payload.goals) ? payload.goals : []).forEach((g) => {
        s.goals.push({
          id: 'demo-g-' + (++s.seq), name: String((g && g.name) || 'Target'),
          targetAmount: Number(g && g.targetAmount) || 0,
          currentAmount: Number(g && g.currentAmount) || 0,
          targetDate: String((g && g.targetDate) || '')
        });
      });
      (Array.isArray(payload.recurring) ? payload.recurring : []).forEach((r) => {
        s.recurring.push(Object.assign({ id: 'demo-r-' + (++s.seq) }, r));
      });
      (Array.isArray(payload.assets) ? payload.assets : []).forEach((a) => {
        s.assets.push(Object.assign({ id: 'demo-a-' + (++s.seq) }, a));
      });
      (Array.isArray(payload.quickTemplates) ? payload.quickTemplates : []).forEach((tpl) => {
        if (!tpl || typeof tpl !== 'object') return;
        const walletId = walletIdByName.get(String(tpl.walletName || '').toLocaleLowerCase()) || '';
        const clean = Object.assign({}, tpl, { walletId });
        delete clean.walletName;
        s.quickTemplates = Array.isArray(s.quickTemplates) ? s.quickTemplates : [];
        if (!s.quickTemplates.some((x) => String(x.id) === String(clean.id))) s.quickTemplates.push(clean);
      });
      if (payload.debtDueDates && typeof payload.debtDueDates === 'object') {
        s.debtDueDates = Object.assign({}, s.debtDueDates, payload.debtDueDates);
      }
      return { restored: true };
    },
    api_getWorkspaces: () => ({ workspaces: [], migrationNeeded: false })
  };

  root.__mkDemo = {
    CORE_VIEWS: ['dashboard', 'form-transaction', 'laporan', 'histori', 'budgeting', 'updates'],
    createSeedState: createDemoSeed,
    resetState: () => { demoState = createDemoSeed(); return formatDemoPayload(); },
    handleCall: async (fn, args) => {
      const handler = demoHandlers[fn];
      if (!handler) throw demoFeatureLockedError();
      return handler(...(Array.isArray(args) ? args : []));
    }
  };

  root.startDemoMode = async function () {
    if (root.mkMotion) root.mkMotion.showBrandLoading('Menyiapkan mode demo…', 'Menyiapkan data contoh', true);
    root.__mkDemoMode = true;
    root.__mkDemo.resetState();
    if (typeof root.__mkApplySessionIdentity === 'function') {
      root.__mkApplySessionIdentity('Mode Demo', 'user');
    } else {
      root.sessionUser = 'Mode Demo';
      root.sessionRole = 'user';
    }
    if (typeof root.__mkCloseAuthEntry === 'function') root.__mkCloseAuthEntry();
    if (typeof core.resolveReady === 'function') core.resolveReady();
    try {
      if (root.isDataReady === true && typeof root.refreshFromServer === 'function') {
        if (root.mkMotion) root.mkMotion.stepBrandLoading('Menggambar dashboard');
        await root.refreshFromServer(root.__mkDemo.resetState());
      } else if (!root.__mkInitialLoadInFlight && typeof root.retryInitialAppLoad === 'function') {
        await root.retryInitialAppLoad();
      }
    } finally {
      if (root.mkMotion) root.mkMotion.hideBrandLoading();
    }
  };

  root.resetDemoMode = async function () {
    if (!root.__mkDemoMode) return;
    const fresh = root.__mkDemo.resetState();
    if (typeof root.refreshFromServer === 'function') await root.refreshFromServer(fresh);
    if (typeof root.Swal !== 'undefined' && typeof root.Swal.fire === 'function') {
      const en = typeof localStorage !== 'undefined' && localStorage.getItem('lang') === 'en';
      root.Swal.fire({
        icon: 'success',
        title: en ? 'Demo data reset' : 'Data demo direset',
        timer: 1200,
        showConfirmButton: false,
        customClass: { popup: typeof root.getSwalClass === 'function' ? root.getSwalClass() : '' }
      });
    }
  };

  root.exitDemoMode = async function (authMode) {
    if (root.mkMotion) root.mkMotion.showBrandLoading('Keluar dari mode demo…', 'Menyiapkan layar masuk', true);
    root.__mkDemoMode = false;
    demoState = null;
    try {
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.setItem('mk_post_demo_auth', authMode === 'login' ? 'login' : 'register');
      }
    } catch (_) { /* ignore */ }
    if (typeof root.location !== 'undefined' && typeof root.location.reload === 'function') {
      root.location.reload();
    }
  };

  root.callServer = async function (fn, ...args) {
    if (root.__mkDemoMode) return root.__mkDemo.handleCall(fn, args);
    await core.ready;
    if (root.__mkDemoMode) return root.__mkDemo.handleCall(fn, args);
    const h = core.handlers[fn];
    if (!h) throw new Error('Fungsi server belum tersedia: ' + fn);
    return h.apply(core.handlers, args);
  };

  if (typeof core.bootAuth === 'function') {
    core.bootAuth();
  }
})(typeof window !== 'undefined' ? window : globalThis);
