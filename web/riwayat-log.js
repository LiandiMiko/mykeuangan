// @depends-on: finance-analysis-core.js
/* ============================================================
   RIWAYAT MUTASI & INVESTASI — Gelombang 4 v3.30

   Transfer (DB.transfers) bukan transaksi: pindah antardompet,
   tarik tunai, bayar tagihan kartu, dan top-up investasi lewat
   Aset (RPC top_up_asset menulis transfer kind 'investasi' tanpa
   dompet tujuan). Dulu hanya tampil di "Mutasi terakhir" tab Aset,
   jadi saldo BCA turun tanpa jejak di Histori/Dashboard.

   Modul ini MURNI (tanpa DOM, tanpa menulis data): penggabungan
   transaksi + transfer untuk "Transaksi Terakhir", penyaring
   transfer Histori, total harian, dan ringkasan "Ditabung &
   diinvestasikan". Dipakai ui-dashboard.js + ui-feat-analytics.js,
   dites lewat require() di tests/v330-riwayat-mutasi.test.js.

   Aturan ringkasan tabungan (dikunci tes):
   - transfer kind 'investasi' (atau tanpa dompet tujuan) dari
     dompet IDR: dihitung nominalnya (biaya admin tidak);
   - transaksi Pengeluaran IDR berkategori diawali "Investasi" /
     "Tabungan" (Investasi, Tabungan & Target, Tabungan Baru):
     dihitung, KECUALI ia kembar transfer investasi di atas
     (tanggal + dompet + nominal sama) — gerakan uang yang sama
     dicatat dua kali hanya dihitung sekali;
   - Total Pengeluaran Dashboard TIDAK diubah: transfer tetap di
     luar pengeluaran, transaksi berkategori tetap di dalamnya.
   ============================================================ */
(function (root) {
  'use strict';

  const SUBTYPES = ['transfer', 'tarik_tunai', 'bayar_kartu', 'investasi'];
  const SAVINGS_CATEGORY_RE = /^(investasi|tabungan)(?![a-z])/;

  function isoDay(v) { return String(v == null ? '' : v).slice(0, 10); }
  function coreApi(opts) {
    return (opts && opts.core) || root.FinanceAnalysisCore || null;
  }

  function walletMapOf(wallets) {
    const map = new Map();
    (Array.isArray(wallets) ? wallets : []).forEach((w) => {
      if (w && w.id != null) map.set(String(w.id), w);
    });
    return map;
  }

  function walletCurrencyOf(w) {
    return String((w && w.currency) || 'IDR').trim().toUpperCase() || 'IDR';
  }

  // Server hanya menulis 'transfer' / 'investasi'; 'tarik_tunai'
  // datang dari bot Telegram, demo, dan restore lama. Tarik tunai
  // dan bayar kartu dikenali dari jenis dompet, bukan kolom baru.
  function transferSubtype(x, walletById) {
    if (!x) return 'transfer';
    if (x.kind === 'investasi' || !x.toWallet) return 'investasi';
    const map = walletById instanceof Map ? walletById : null;
    const from = map ? map.get(String(x.fromWallet)) : null;
    const to = map ? map.get(String(x.toWallet)) : null;
    if (to && (to.kind === 'credit_card' || to.kind === 'paylater')) return 'bayar_kartu';
    if (x.kind === 'tarik_tunai' || (from && to && from.kind === 'bank' && to.kind === 'cash')) return 'tarik_tunai';
    return 'transfer';
  }

  function transferFromCurrency(x, walletById) {
    if (x && x.fromCurrency) return String(x.fromCurrency).trim().toUpperCase() || 'IDR';
    const map = walletById instanceof Map ? walletById : null;
    return walletCurrencyOf(map ? map.get(String(x && x.fromWallet)) : null);
  }

  // Urutan transfer terbaru dulu. Tanggal sama: yang lebih belakang
  // di DB.transfers dulu (sisipan antrean offline / refresh terbaru
  // ada di ujung), sama dengan aturan _idx transaksi.
  function sortTransfersDesc(list) {
    return (Array.isArray(list) ? list : [])
      .map((item, i) => ({ item, i }))
      .filter((e) => e.item)
      .sort((a, b) => (isoDay(a.item.tanggal) < isoDay(b.item.tanggal) ? 1
        : isoDay(a.item.tanggal) > isoDay(b.item.tanggal) ? -1 : b.i - a.i))
      .map((e) => e.item);
  }

  // Gabung dua daftar yang SUDAH terurut terbaru dulu (transaksi
  // dari computeDashboardPeriod, transfer dari sortTransfersDesc)
  // dalam satu lintasan. Tanggal sama: transaksi dulu, lalu
  // transfer — urutan masing-masing sumber dipertahankan.
  function mergeLogEntries(txRows, tfRows, limit) {
    const txs = Array.isArray(txRows) ? txRows : [];
    const tfs = Array.isArray(tfRows) ? tfRows : [];
    const max = Number.isFinite(limit) && limit >= 0 ? limit : txs.length + tfs.length;
    const out = [];
    let i = 0;
    let j = 0;
    while (out.length < max && (i < txs.length || j < tfs.length)) {
      if (j >= tfs.length || (i < txs.length && isoDay(txs[i].tanggal) >= isoDay(tfs[j].tanggal))) {
        out.push({ type: 'tx', item: txs[i] });
        i += 1;
      } else {
        out.push({ type: 'tf', item: tfs[j] });
        j += 1;
      }
    }
    return out;
  }

  // Penyaring transfer Histori: periode siklus, dompet (asal ATAU
  // tujuan), dan kata kunci atas catatan, nama dompet, label jenis,
  // dan tanggal. Satu lintasan + satu sort; nama dompet dari Map.
  function filterHistoriTransfers(transfers, options) {
    const o = options || {};
    const inPeriod = typeof o.inPeriod === 'function' ? o.inPeriod : () => true;
    const walletId = o.walletId ? String(o.walletId) : '';
    const q = String(o.query || '').trim().toLowerCase();
    const map = o.walletById instanceof Map ? o.walletById : walletMapOf(o.wallets);
    const labelOf = typeof o.labelOf === 'function' ? o.labelOf : (s) => s;
    const toLabel = String(o.investLabel || '');
    const nameOf = (id) => {
      const w = map.get(String(id));
      return w ? String(w.name || '') : '';
    };
    const rows = (Array.isArray(transfers) ? transfers : []).filter((x) => {
      if (!x || !inPeriod(x.tanggal)) return false;
      if (walletId && String(x.fromWallet) !== walletId && String(x.toWallet || '') !== walletId) return false;
      if (!q) return true;
      const hay = [
        x.keterangan, nameOf(x.fromWallet), x.toWallet ? nameOf(x.toWallet) : toLabel,
        labelOf(transferSubtype(x, map)), isoDay(x.tanggal)
      ].join(' ').toLowerCase();
      return hay.includes(q);
    });
    return sortTransfersDesc(rows);
  }

  // Total "dipindah" per tanggal untuk header grup Histori: rupiah
  // saja (dompet asal IDR), satu lintasan — bukan filter per hari.
  function transferDayTotals(rows, walletById) {
    const map = walletById instanceof Map ? walletById : new Map();
    const totals = new Map();
    (Array.isArray(rows) ? rows : []).forEach((x) => {
      if (!x) return;
      const day = isoDay(x.tanggal);
      if (!totals.has(day)) totals.set(day, 0);
      if (transferFromCurrency(x, map) !== 'IDR') return;
      totals.set(day, totals.get(day) + (Number(x.nominal) || 0));
    });
    return totals;
  }

  function isSavingsCategory(kategori) {
    const key = String(kategori || '').trim().toLocaleLowerCase();
    return SAVINGS_CATEGORY_RE.test(key);
  }

  // Kunci kembar transfer investasi <-> transaksi kategori: tanggal,
  // dompet, nominal ke sen. Transaksi tanpa dompet milik dompet
  // pertama (aturan saldo yang sama dengan computeWalletBalances).
  function twinKey(day, walletId, nominal) {
    return day + '|' + String(walletId || '') + '|' + Math.round((Number(nominal) || 0) * 100);
  }

  function computeSavingsSummary(input) {
    const o = input || {};
    const core = coreApi(o);
    const wallets = Array.isArray(o.wallets) ? o.wallets : [];
    const map = walletMapOf(wallets);
    const defaultWalletId = wallets[0] && wallets[0].id != null ? String(wallets[0].id) : '';
    const inPeriod = typeof o.inPeriod === 'function' ? o.inPeriod : () => true;
    const countable = (tx) => (core && typeof core.isCountableFlowTx === 'function'
      ? core.isCountableFlowTx(tx, wallets)
      : !/^(utang|piutang|penyesuaian saldo)/i.test(String((tx && tx.kategori) || '').trim()));
    const out = {
      total: 0, transferTotal: 0, categoryTotal: 0,
      transferCount: 0, categoryCount: 0, pairedCount: 0
    };
    const twins = new Map();
    (Array.isArray(o.transfers) ? o.transfers : []).forEach((x) => {
      if (!x || !inPeriod(x.tanggal)) return;
      if (transferSubtype(x, map) !== 'investasi') return;
      if (transferFromCurrency(x, map) !== 'IDR') return;
      const n = Number(x.nominal) || 0;
      if (!(n > 0)) return;
      out.transferTotal += n;
      out.transferCount += 1;
      const key = twinKey(isoDay(x.tanggal), x.fromWallet, n);
      twins.set(key, (twins.get(key) || 0) + 1);
    });
    (Array.isArray(o.transactions) ? o.transactions : []).forEach((tx) => {
      if (!tx || tx.tipe !== 'Pengeluaran' || !inPeriod(tx.tanggal)) return;
      if (!isSavingsCategory(tx.kategori) || !countable(tx)) return;
      const n = Number(tx.nominal) || 0;
      if (!(n > 0)) return;
      const key = twinKey(isoDay(tx.tanggal), tx.walletId || defaultWalletId, n);
      const left = twins.get(key) || 0;
      if (left > 0) {
        twins.set(key, left - 1);
        out.pairedCount += 1;
        return;
      }
      out.categoryTotal += n;
      out.categoryCount += 1;
    });
    out.total = out.transferTotal + out.categoryTotal;
    return out;
  }

  const api = {
    SUBTYPES,
    walletMapOf,
    transferSubtype,
    transferFromCurrency,
    sortTransfersDesc,
    mergeLogEntries,
    filterHistoriTransfers,
    transferDayTotals,
    isSavingsCategory,
    computeSavingsSummary
  };
  root.mkRiwayatLog = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
