// @depends-on: riwayat-log.js, ui-state.js, ui-dashboard.js, ui-wallets.js
/* global DB, Swal, escapeHtmlJS, getSwalClass, t */
/* ============================================================
   DETAIL TRANSFER — Gelombang 4 v3.40 (dimuat malas)

   Dibuka dari laci aksi baris transfer (Histori "Mutasi &
   Investasi" dan Transaksi Terakhir). Hanya MEMBACA DB.transfers;
   tombolnya meneruskan ke aksi transfer yang sudah ada di
   ui-wallets.js: duplicateTransfer (salin, terisi, tersimpan hanya
   sesudah Simpan) dan deleteTransfer (dengan konfirmasi sendiri).
   Tidak ada API ubah transfer (api_updateTransfer) — detail
   menjelaskannya jujur alih-alih memalsukan "edit" dengan
   hapus+tambah diam-diam.
   ============================================================ */
(function (root) {
  'use strict';

  function lib() { return root.mkRiwayatLog || null; }

  function moneyIn(amount, cur) {
    if (typeof root.formatMoney === 'function') return root.formatMoney(amount, cur);
    return 'Rp ' + Number(amount || 0).toLocaleString('id-ID');
  }

  function rowHtml(label, value, opts) {
    const strong = opts && opts.strong;
    return `<div class="flex items-start justify-between gap-3 py-2 border-b border-slate-100 dark:border-slate-800 last:border-0">
      <dt class="text-xs font-semibold text-slate-500 dark:text-slate-400 shrink-0">${escapeHtmlJS(label)}</dt>
      <dd class="text-sm ${strong ? 'font-extrabold' : 'font-semibold'} text-slate-800 dark:text-slate-100 text-right tabular-nums break-words min-w-0">${escapeHtmlJS(value)}</dd>
    </div>`;
  }

  // Model detail murni dari satu transfer (dites lewat __mkRiwayatDetail).
  function transferDetailModel(x, wallets) {
    const L = lib();
    const map = L ? L.walletMapOf(wallets) : new Map();
    const sub = L ? L.transferSubtype(x, map) : 'transfer';
    const nameOf = (id) => { const w = map.get(String(id)); return w ? String(w.name || '') : '-'; };
    const fromCur = L ? L.transferFromCurrency(x, map) : 'IDR';
    const toW = x.toWallet ? map.get(String(x.toWallet)) : null;
    const toCur = String(x.toCurrency || (toW && toW.currency) || fromCur).toUpperCase();
    const nominal = Number(x.nominal) || 0;
    const fee = Math.max(0, Number(x.fee) || 0);
    const hasTo = Boolean(x.toWallet);
    const toNominal = (x.toNominal !== null && x.toNominal !== undefined && x.toNominal !== '') ? Number(x.toNominal) : nominal;
    const cross = hasTo && fromCur !== toCur;
    return {
      id: String(x.id),
      subtype: sub,
      tanggal: String(x.tanggal || '').slice(0, 10),
      from: nameOf(x.fromWallet),
      to: hasTo ? nameOf(x.toWallet) : '',
      fromCur, toCur, nominal, fee, cross,
      toNominal: cross ? toNominal : nominal,
      rate: cross && nominal > 0 ? toNominal / nominal : null,
      totalOut: nominal + fee,
      keterangan: String(x.keterangan || '')
    };
  }

  async function openTransferDetail(id) {
    const x = ((typeof DB !== 'undefined' && DB && DB.transfers) || []).find((tr) => tr && String(tr.id) === String(id));
    if (!x || typeof Swal === 'undefined') return;
    const m = transferDetailModel(x, (DB && DB.wallets) || []);
    const kindLabel = typeof root.transferLabel === 'function' ? root.transferLabel(m.subtype) : m.subtype;
    const dateText = typeof root.formatTanggalLokal === 'function' ? root.formatTanggalLokal(m.tanggal) : m.tanggal;
    const rows = [
      rowHtml(t('tf.d_date'), dateText),
      rowHtml(t('tf.d_type'), kindLabel),
      rowHtml(t('tf.d_from'), m.from),
      rowHtml(t('tf.d_to'), m.to || t('tf.to_investasi')),
      rowHtml(t('tf.d_amount'), moneyIn(m.nominal, m.fromCur), { strong: true })
    ];
    if (m.cross) {
      rows.push(rowHtml(t('tf.d_received'), moneyIn(m.toNominal, m.toCur)));
      rows.push(rowHtml(t('tf.d_rate'), '1 ' + m.fromCur + ' = ' + Number(m.rate).toLocaleString('id-ID', { maximumFractionDigits: 6 }) + ' ' + m.toCur));
    }
    rows.push(rowHtml(t('tf.d_fee'), m.fee > 0 ? moneyIn(m.fee, m.fromCur) : t('tf.no_fee')));
    rows.push(rowHtml(t('tf.d_total_out').replace('{wallet}', m.from), moneyIn(m.totalOut, m.fromCur)));
    rows.push(rowHtml(t('tf.d_note'), m.keterangan || '—'));
    const notes = [];
    if (m.subtype === 'investasi') notes.push(t('tf.d_invest_note'));
    notes.push(t('tf.d_edit_note'));
    const res = await Swal.fire({
      title: escapeHtmlJS(m.to ? m.from + ' → ' + m.to : m.from + ' → ' + t('tf.to_investasi')),
      html: `<div class="text-left">
        <dl class="rounded-2xl border border-slate-200 dark:border-slate-700 px-3.5">${rows.join('')}</dl>
        ${notes.map((n) => `<p class="mt-2.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">${escapeHtmlJS(n)}</p>`).join('')}
      </div>`,
      showCancelButton: true,
      showDenyButton: true,
      confirmButtonText: t('tx.dup_short'),
      denyButtonText: t('btn.hapus'),
      cancelButtonText: t('btn.tutup'),
      denyButtonColor: '#e11d48',
      // G4-L1: detail transfer berisi nominal, ikut ditutup closeSensitiveSheets() saat terkunci.
      customClass: { popup: ((typeof getSwalClass === 'function' ? getSwalClass() : '') + ' mk-sensitive-swal').trim() }
    });
    if (res.isConfirmed && typeof root.duplicateTransfer === 'function') root.duplicateTransfer(m.id);
    else if (res.isDenied && typeof root.deleteTransfer === 'function') root.deleteTransfer(m.id);
  }

  root.openTransferDetail = openTransferDetail;
  root.__mkRiwayatDetail = { transferDetailModel };
  if (typeof module !== 'undefined' && module.exports) module.exports = { transferDetailModel };
})(typeof window !== 'undefined' ? window : globalThis);
