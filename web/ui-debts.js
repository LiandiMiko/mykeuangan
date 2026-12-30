// @depends-on: error-messages.js, ui-state.js
/* global DB, Swal, callServer, refreshFromServer, formatRupiah, escapeHtmlJS, renderHtml, parseFormattedNominal, bindNominalInputs, getSwalClass, showActionError, walletOptions, walletBalances, localToday, t */
/* ============================================================
   DEBT & RECEIVABLES (UTANG / PIUTANG)
   ============================================================ */
(function (root) {
  'use strict';

  // Ringan penantang PR #90: mata uang transaksi konsisten dengan
  // core — snapshot currency, fallback dompet pemiliknya (bukan
  // asal IDR bila kolom currency kosong tapi dompetnya valas).
  function isIdrDebtTx(tx) {
    const core = root.FinanceAnalysisCore;
    if (core && typeof core.isIdrTx === 'function') return core.isIdrTx(tx, DB.wallets || []);
    const cur = String((tx && tx.currency) || '').trim().toUpperCase();
    if (cur) return cur === 'IDR';
    const w = (DB.wallets || []).find((x) => x && String(x.id) === String(tx && tx.walletId));
    return !w || String(w.currency || 'IDR').trim().toUpperCase() === 'IDR';
  }

  function computeDebtBalances() {
    const debtBal = { UtangApp: {}, UtangPerson: {}, Piutang: {} };
    (DB.entities.UtangApp || []).forEach((e) => { debtBal.UtangApp[e] = 0; });
    (DB.entities.UtangPerson || []).forEach((e) => { debtBal.UtangPerson[e] = 0; });
    (DB.entities.Piutang || []).forEach((e) => { debtBal.Piutang[e] = 0; });

    (DB.transactions || []).forEach((tx) => {
      // G5: kartu utang/piutang berbasis Rupiah; transaksi dompet
      // valas tidak dicampur ke saldo entitas IDR.
      if (!isIdrDebtTx(tx)) return;
      const match = /^(UtangApp|UtangPerson|Piutang) - (.+)$/i.exec(String(tx.kategori || ''));
      if (!match) return;
      const group = Object.keys(debtBal).find(g => g.toLowerCase() === match[1].toLowerCase());
      const name = match[2];
      const amount = Number(tx.nominal) || 0;
      const delta = group === 'Piutang' ? (tx.tipe === 'Pengeluaran' ? amount : -amount)
        : (tx.tipe === 'Pemasukan' ? amount : -amount);
      debtBal[group][name] = (debtBal[group][name] || 0) + delta;
    });
    return debtBal;
  }

  // v3.40: entitas PayLater lama (UtangApp) bisa dipindah ke dompet
  // PayLater bernama sama (web/ui-kredit.js). Tombol disembunyikan
  // bila sudah pindah: dompet kredit bernama sama ada dan sisa 0.
  function hasCreditWalletNamed(name) {
    const key = String(name || '').trim().toLocaleLowerCase();
    return (DB.wallets || []).some((w) => {
      const k = String((w && w.kind) || '').toLowerCase();
      return (k === 'credit_card' || k === 'paylater') && String(w.name || '').trim().toLocaleLowerCase() === key;
    });
  }

  function buildDebtCard(group, name, bal, iconCol, btnAddTxt, btnPayTxt, hasTx) {
    let iconName = 'user-circle';
    if (group === 'UtangApp') iconName = 'device-mobile';
    if (group === 'Piutang') iconName = 'hand-coins';
    const safeName = escapeHtmlJS(name);
    const safeGroup = escapeHtmlJS(group);
    const shopBtn = group === 'UtangApp' && (bal > 0 || !hasCreditWalletNamed(name))
      ? `<button type="button" data-action="useDebtEntityForShopping" data-args="${escapeHtmlJS(JSON.stringify([name]))}" class="mt-2 w-full min-h-11 px-3 py-2 rounded-xl border border-indigo-200 dark:border-indigo-500/30 bg-indigo-50 dark:bg-indigo-500/10 text-indigo-800 dark:text-indigo-200 text-xs font-bold hover:bg-indigo-100 dark:hover:bg-indigo-500/20 transition-colors inline-flex items-center justify-center gap-1.5"><i class="ph ph-hand-coins text-sm" aria-hidden="true"></i>${escapeHtmlJS(t('kredit.use_for_shop'))}</button>`
      : '';

    return `
      <div class="p-5 bg-slate-50 dark:bg-slate-800/50 rounded-2xl border border-slate-100 dark:border-slate-800 relative group transition-colors">
        <div class="flex justify-between items-start mb-3">
          <div class="flex items-center gap-2">
            <div class="w-8 h-8 rounded-full flex items-center justify-center bg-white dark:bg-slate-700 shadow-sm ${iconCol}">
              <i class="ph ph-${iconName} text-lg"></i>
            </div>
            <p class="font-bold text-slate-800 dark:text-white truncate max-w-[120px]" title="${safeName}">${safeName}</p>
          </div>
          <div class="flex gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 transition-opacity">
            <button type="button" data-debt-action="edit" data-debt-group="${safeGroup}" data-debt-name="${safeName}" aria-label="Edit ${safeName}" class="w-10 h-10 text-blue-700 dark:text-blue-400 hover:text-blue-800">
              <i class="ph ph-pencil" aria-hidden="true"></i>
            </button>
            <button type="button" data-debt-action="delete" data-debt-group="${safeGroup}" data-debt-name="${safeName}" aria-label="Hapus ${safeName}" class="w-10 h-10 text-rose-600 dark:text-rose-400 hover:text-rose-700">
              <i class="ph ph-trash" aria-hidden="true"></i>
            </button>
          </div>
        </div>
        <p class="text-xl font-black mb-1 text-slate-800 dark:text-white tabular-nums">${formatRupiah(bal).replace(',00', '')}</p>
        ${bal < 0 ? '<p class="text-xs font-bold text-amber-700 dark:text-amber-300 mb-3">Lebih bayar — saldo negatif, periksa catatan bayar terakhir.</p>' : bal === 0 && hasTx ? '<p class="text-xs font-bold text-emerald-700 dark:text-emerald-300 mb-3">Lunas</p>' : bal === 0 ? '<p class="text-xs font-bold text-slate-500 dark:text-slate-400 mb-3">Belum ada transaksi</p>' : '<p class="mb-3"></p>'}
        <div class="flex gap-2">
          <button type="button" data-debt-action="add" data-debt-group="${safeGroup}" data-debt-name="${safeName}" class="flex-1 min-h-[44px] py-2 bg-white dark:bg-slate-700 rounded-xl border border-slate-200 dark:border-slate-600 text-xs font-bold shadow-sm hover:bg-slate-100 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 transition-colors">
            ${btnAddTxt}
          </button>
          <button type="button" data-debt-action="pay" data-debt-group="${safeGroup}" data-debt-name="${safeName}" class="flex-1 min-h-[44px] py-2 bg-brand text-white rounded-xl text-xs font-bold shadow-sm hover:bg-brand-hover transition-colors">
            ${btnPayTxt}
          </button>
        </div>
        ${hasTx ? `<button type="button" data-debt-action="review" data-debt-group="${safeGroup}" data-debt-name="${safeName}" class="mt-2 min-h-11 w-full text-sm font-bold text-brand dark:text-brand-ink">${escapeHtmlJS(t('utang.history'))}</button>` : ''}
        ${shopBtn}
      </div>`;
  }

  function bindDebtCardActions(container) {
    container.querySelectorAll('[data-debt-action]').forEach((button) => {
      button.addEventListener('click', () => {
        const { debtAction, debtGroup, debtName } = button.dataset;
        if (debtAction === 'review') {
          reviewDebt(debtGroup, debtName);
        } else if (debtAction === 'edit' || debtAction === 'delete') {
          manageDebtEntity(debtAction, debtGroup, debtName);
        } else if (debtAction === 'add' || debtAction === 'pay') {
          transactDebt(debtAction, debtGroup, debtName);
        }
      });
    });
  }

  const archiveCodes = { UtangApp: 'A', UtangPerson: 'U', Piutang: 'P' };
  const archiveCategory = (group, name) => (group === 'Piutang' ? 'Piutang#' : 'Utang#') + archiveCodes[group] + ': ' + name;
  const activeCategory = (group, name) => group + ' - ' + name;

  function renderDebtArchive() {
    const panel = document.getElementById('debtArchive');
    if (!panel || !panel.querySelector) return;
    const items = new Map();
    for (const tx of DB.transactions || []) {
      const m = /^(?:Utang#([AU])|Piutang#(P)): (.+)$/.exec(tx.kategori);
      if (!m) continue;
      const group = Object.keys(archiveCodes).find(g => archiveCodes[g] === (m[1] || m[2]));
      items.set(tx.kategori, { group, name: m[3] });
    }
    panel.hidden = !items.size;
    const list = panel.querySelector('div');
    if (!list) return;
    list.replaceChildren();
    for (const { group, name } of items.values()) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'block w-full min-h-11 text-left break-words font-semibold';
      button.textContent = t('utang.restore') + ' · ' + activeCategory(group, name);
      button.addEventListener('click', () => reviewDebt(group, name, true));
      list.appendChild(button);
    }
  }

  async function reviewDebt(group, name, restore = false) {
    const owner = root.__mkAuthUserId;
    const active = activeCategory(group, name);
    const archive = archiveCategory(group, name);
    const rows = (DB.transactions || []).filter(tx => tx.kategori === (restore ? archive : active));
    const warn = key => Swal.fire({ icon: 'warning', text: t(key), customClass: { popup: getSwalClass() } });
    if (!owner || root.hideNominal) return warn('utang.unlock');
    if (!rows.length || DB.transactions.some(tx => tx.kategori !== active &&
        String(tx.kategori).toLowerCase() === active.toLowerCase())) return warn('utang.reconcile');
    if (active.length > 80 || archive.length > 80 ||
        rows.some(tx => !isIdrDebtTx(tx) || tx.splitGroupId || !tx.id || !tx.version) ||
        DB.transactions.some(tx => tx.kategori === (restore ? active : archive)) ||
        (restore && DB.entities[group]?.includes(name))) return warn('utang.blocked');
    const expected = Object.fromEntries(rows.map(tx => [tx.id, tx.version]));
    const seen = new Set();
    let balance = 0;
    const lines = rows.slice().sort((a,b) => String(b.tanggal).localeCompare(a.tanggal)).map(tx => {
      const key = JSON.stringify([tx.tanggal, tx.tipe, Number(tx.nominal), tx.walletId, tx.keterangan || '']);
      const duplicate = seen.has(key);
      seen.add(key);
      const positive = group === 'Piutang' ? tx.tipe === 'Pengeluaran' : tx.tipe === 'Pemasukan';
      balance += (positive ? 1 : -1) * Number(tx.nominal);
      const label = group === 'Piutang' ? (positive ? 'utang.btn_beri' : 'utang.btn_terima') :
        (positive ? 'utang.btn_pinjam' : 'utang.btn_bayar');
      return '<li class="py-2 border-b">' + escapeHtmlJS(tx.tanggal + ' · ' + t(label) + ' · ' + formatRupiah(tx.nominal)) +
        (duplicate ? ' <strong class="text-amber-700 dark:text-amber-300">' + escapeHtmlJS(t('utang.possible_duplicate')) + '</strong>' : '') + '</li>';
    });
    const action = t(restore ? 'utang.restore' : 'utang.archive');
    const answer = await Swal.fire({
      titleText: name,
      html: '<div class="text-left text-sm"><strong>' + escapeHtmlJS(t('utang.balance') + ' · ' + formatRupiah(balance)) +
        '</strong><ul class="max-h-48 overflow-y-auto my-3">' + lines.join('') + '</ul>' +
        escapeHtmlJS(t(restore ? 'utang.restore_note' : 'utang.archive_note')) + '</div>',
      showCancelButton: true, focusCancel: true, confirmButtonText: action, cancelButtonText: t('btn.batal'),
      customClass: { popup: getSwalClass() }
    });
    if (!answer.isConfirmed || owner !== root.__mkAuthUserId || root.hideNominal) return;
    try {
      const patch = await callServer('api_archiveDebt', owner, group, name, restore, expected);
      if (owner === root.__mkAuthUserId) await refreshFromServer(patch);
    } catch (_) {
      if (owner === root.__mkAuthUserId) await warn('utang.recheck');
    }
  }

  function renderDebtLists() {
    renderDebtArchive();
    const debtBal = computeDebtBalances();
    // U22/U23: ringkasan total satu sumber + rekonsiliasi kategori
    // utang/piutang non-kanonis (mis. "Utang Spinjam") yang masuk
    // total Dashboard tapi tidak punya kartu entitas.
    const sumGroup = (g) => Object.values(debtBal[g]).reduce((a, b) => a + b, 0);
    let otherUtang = 0; let otherPiutang = 0; const otherNames = new Set();
    (DB.transactions || []).forEach((tx) => {
      if (!isIdrDebtTx(tx)) return;
      const cat = String(tx.kategori || '').trim();
      if (/^(?:Utang#[AU]|Piutang#P): .+$/.test(cat) || !/^(utang|piutang)/i.test(cat)) return;
      if (/^(UtangApp|UtangPerson|Piutang) - .+$/i.test(cat)) return;
      const amt = Number(tx.nominal) || 0; otherNames.add(cat);
      if (/^piutang/i.test(cat)) otherPiutang += tx.tipe === 'Pengeluaran' ? amt : -amt;
      else otherUtang += tx.tipe === 'Pemasukan' ? amt : -amt;
    });
    // v3.40: tagihan dompet kartu kredit/PayLater (IDR) ikut total
    // utang — rumus sama dengan Dashboard (FinanceAnalysisCore
    // .creditBillsIdr di atas saldo dompet yang sama).
    const core = root.FinanceAnalysisCore;
    const creditBills = core && typeof core.creditBillsIdr === 'function' && typeof walletBalances === 'function'
      ? core.creditBillsIdr(DB.wallets || [], walletBalances()).total : 0;
    const totalUtang = sumGroup('UtangApp') + sumGroup('UtangPerson') + otherUtang + creditBills;
    const totalPiutang = sumGroup('Piutang') + otherPiutang;
    const sumEl = document.getElementById('debtSummary');
    if (sumEl) {
      const fmt = (v) => formatRupiah(v).replace(',00', '');
      renderHtml(sumEl, `<div class="grid grid-cols-2 gap-3">
        <div class="p-4 rounded-2xl bg-rose-50 dark:bg-rose-500/10 border border-rose-100 dark:border-rose-500/20"><p class="text-xs font-bold uppercase text-rose-700 dark:text-rose-300">Total utang (sama dengan Dashboard)</p><p class="text-lg font-black tabular-nums">${fmt(totalUtang)}</p>${creditBills > 0 ? `<p class="text-xs font-semibold text-rose-800 dark:text-rose-200 mt-0.5">${escapeHtmlJS(t('kredit.summary_note').replace('{amount}', fmt(creditBills)))}</p>` : ''}</div>
        <div class="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-100 dark:border-emerald-500/20"><p class="text-xs font-bold uppercase text-emerald-700 dark:text-emerald-300">Total piutang (sama dengan Dashboard)</p><p class="text-lg font-black tabular-nums">${fmt(totalPiutang)}</p></div>
      </div>${otherNames.size ? `<p class="text-xs mt-2 text-amber-800 dark:text-amber-200">Termasuk kategori tanpa kartu entitas: ${escapeHtmlJS([...otherNames].join(', '))} (utang ${fmt(otherUtang)}, piutang ${fmt(otherPiutang)}). Ubah kategorinya ke format UtangApp/UtangPerson/Piutang - Nama agar punya kartu.</p>` : ''}`);
    }
    const groups = [
      { id: 'list-utang-app', group: 'UtangApp', iconCol: 'text-rose-500', addTxt: 'Pinjam', payTxt: 'Bayar' },
      { id: 'list-utang-person', group: 'UtangPerson', iconCol: 'text-amber-500', addTxt: 'Pinjam', payTxt: 'Bayar' },
      { id: 'list-piutang', group: 'Piutang', iconCol: 'text-emerald-500', addTxt: 'Beri', payTxt: 'Terima' }
    ];
    const txEntityKeys = new Set();
    (DB.transactions || []).forEach((tx) => {
      const m = /^(UtangApp|UtangPerson|Piutang) - (.+)$/i.exec(String(tx.kategori || ''));
      if (m) txEntityKeys.add(m[1].toLowerCase() + '::' + m[2]);
    });
    groups.forEach((g) => {
      const el = document.getElementById(g.id);
      if (!el) return;
      // U41: empty state berikon + teks kamus + tombol tambah (selaras pola
      // budget/dashboard). Catatan: baris ini juga disentuh Worker A untuk
      // warna teks (U3) — struktur baru ini memakai text-slate-500 yang
      // sudah lolos kontras, jadi perbaikan warna itu terserap di sini.
      const names = Object.keys(debtBal[g.group]);
      const hasTxOf = (n) => txEntityKeys.has(g.group.toLowerCase() + '::' + n);
      const active = names.filter((n) => debtBal[g.group][n] !== 0 || !hasTxOf(n));
      const settled = names.filter((n) => debtBal[g.group][n] === 0 && hasTxOf(n));
      renderHtml(el, (active.map((n) => buildDebtCard(g.group, n, debtBal[g.group][n], g.iconCol, g.addTxt, g.payTxt, hasTxOf(n))).join('') +
        (settled.length ? `<details class="rounded-2xl border border-slate-100 dark:border-slate-800 p-3"><summary class="text-xs font-bold cursor-pointer min-h-11 flex items-center">Lunas (${settled.length}) — ketuk untuk lihat</summary><div class="space-y-3 mt-2">${settled.map((n) => buildDebtCard(g.group, n, 0, g.iconCol, g.addTxt, g.payTxt, true)).join('')}</div></details>` : '')) || `<div class="py-6 px-4 text-center">
          <i class="ph ph-hand-coins text-3xl text-slate-300 dark:text-slate-600 mb-2 block" aria-hidden="true"></i>
          <p class="text-xs font-semibold text-slate-500 dark:text-slate-400">${escapeHtmlJS(t('utang.kosong'))}</p>
          <button type="button" data-action="manageDebtEntity" data-args='["add", "${g.group}"]' class="mt-3 min-h-10 px-3.5 py-2 rounded-xl bg-brand/10 text-brand dark:text-brand-ink text-xs font-bold hover:bg-brand/20 transition-colors">
            + ${escapeHtmlJS(t('utang.add'))}
          </button>
        </div>`);
      bindDebtCardActions(el);
    });
    // v3.40: bagian PayLater & Kartu Kredit dan Arisan di halaman yang
    // sama. Keduanya proxy malas (lazy-modules.js): modulnya baru
    // diunduh bila ada dompet kredit / grup arisan.
    ['renderCreditDebtSection', 'renderArisanPanel'].forEach((name) => {
      if (typeof root[name] !== 'function') return;
      try { root[name](); } catch (e) { console.error(name + ' err:', e); }
    });
  }

  async function manageDebtEntity(action, group, oldName = '') {
    const owner = root.__mkAuthUserId;
    if (action === 'delete') {
      if ((DB.transactions || []).some(tx => String(tx.kategori).toLowerCase() === activeCategory(group, oldName).toLowerCase())) {
        return reviewDebt(group, oldName);
      }
      const r = await Swal.fire({
        title: `Hapus ${escapeHtmlJS(oldName)}?`,
        text: 'Catatan transaksi lama tidak akan terhapus.',
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#e11d48',
        customClass: { popup: getSwalClass() }
      });
      if (!r.isConfirmed || !owner || owner !== root.__mkAuthUserId) return;
      try {
        const patch = await callServer('api_deleteEntity', group, oldName, owner);
        if (owner === root.__mkAuthUserId) await refreshFromServer(patch);
      } catch (e) {
        showActionError(e);
      }
      return;
    }

    const title = action === 'add' ? (group === 'UtangApp' ? 'Nama Aplikasi' : 'Nama Orang') : 'Edit Nama';
    const { value: name } = await Swal.fire({
      title,
      input: 'text',
      inputValue: action === 'edit' ? oldName : '',
      inputPlaceholder: group === 'UtangApp' ? 'Contoh: Kredivo, SPayLater' : 'Contoh: Budi',
      confirmButtonText: t('btn.simpan'),
      cancelButtonText: t('btn.batal'),
      showCancelButton: true,
      customClass: { popup: getSwalClass() }
    });
    if (!owner || owner !== root.__mkAuthUserId) return;
    if (name && name !== oldName) {
      const norm = value => String(value).trim().replace(/\s+/g, ' ').toLowerCase();
      const existing = Object.keys(computeDebtBalances()[group]);
      if (existing.some(n => n !== oldName && norm(n) === norm(name)) ||
          DB.transactions.some(tx => norm(tx.kategori) === norm(archiveCategory(group, name)))) {
        return Swal.fire({ icon: 'warning', text: t('utang.duplicate_name') });
      }
      try {
        const data = action === 'add'
          ? await callServer('api_addEntity', group, name)
          : await callServer('api_updateEntity', group, oldName, name);
        if (owner === root.__mkAuthUserId) await refreshFromServer(data);
      } catch (e) {
        showActionError(e);
      }
    }
  }

  async function transactDebt(type, group, name) {
    const isDebtGroup = group === 'UtangApp' || group === 'UtangPerson';
    const isIncome = isDebtGroup ? (type === 'add') : (type === 'pay');
    const title = isDebtGroup
      ? (type === 'add' ? `Pinjam dari ${name}` : `Bayar utang ke ${name}`)
      : (type === 'add' ? `Beri pinjaman ke ${name}` : `Terima bayaran dari ${name}`);

    const affectsCash = !(isDebtGroup && type === 'add');
    // Utang/piutang berbasis Rupiah: pemilih dompet hanya IDR.
    const hasIdrWallet = (DB.wallets || []).some((w) => String(w.currency || 'IDR').toUpperCase() === 'IDR');
    const walletSel = affectsCash && hasIdrWallet
      ? `<div><label for="swal-wallet" class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">${isIncome ? 'Masuk ke dompet (Rupiah)' : 'Dibayar dari dompet (Rupiah)'}</label><select id="swal-wallet" class="swal2-input" style="margin:0;width:100%">${walletOptions('', false, { idrOnly: true })}</select></div>`
      : (affectsCash ? '<p class="text-xs text-amber-700 dark:text-amber-300">Belum ada dompet Rupiah; transaksi ini dicatat tanpa dompet. Buat dompet IDR agar saldo kas ikut bergerak.</p>' : '');

    const { value: formVals } = await Swal.fire({
      title: escapeHtmlJS(title),
      html: `
        <div class="text-left space-y-3">
          <div>
            <label for="swal-nom" class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Nominal (Rp)</label>
            <input id="swal-nom" class="swal2-input tabular-nums" style="margin:0;width:100%" type="text" inputmode="numeric" placeholder="0">
          </div>
          <div>
            <label for="swal-ket" class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Catatan (opsional)</label>
            <input id="swal-ket" class="swal2-input" style="margin:0;width:100%" type="text" placeholder="Contoh: Cicilan ke-1">
          </div>
          <div>
            <label for="swal-date" class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Tanggal Transaksi</label>
            <input id="swal-date" class="swal2-input" style="margin:0;width:100%" type="date" value="${localToday()}">
          </div>
          ${walletSel}
        </div>`,
      focusConfirm: false,
      showCancelButton: true,
      confirmButtonText: t('btn.simpan'),
      cancelButtonText: t('btn.batal'),
      customClass: { popup: getSwalClass() },
      didOpen: () => bindNominalInputs(['swal-nom']),
      preConfirm: () => {
        const rawNom = document.getElementById('swal-nom').value;
        const parsedNom = Math.round(parseFormattedNominal(rawNom));
        if (!parsedNom || parsedNom <= 0) {
          Swal.showValidationMessage('Isi nominal lebih dari 0.');
          return false;
        }
        return [
          rawNom,
          document.getElementById('swal-ket').value,
          (document.getElementById('swal-wallet') || {}).value || '',
          (document.getElementById('swal-date') || {}).value || localToday()
        ];
      }
    });

    if (formVals && formVals[0]) {
      const nominal = Math.round(parseFormattedNominal(formVals[0]));
      if (!nominal || nominal <= 0) return;
      const payload = {
        tanggal: (formVals[3] || '').slice(0, 10) || localToday(),
        tipe: isIncome ? 'Pemasukan' : 'Pengeluaran',
        kategori: `${group} - ${name}`,
        nominal,
        keterangan: formVals[1] || '',
        walletId: formVals[2] || ''
      };
      try {
        await refreshFromServer(await callServer('api_addTransaction', payload));
        Swal.fire({ icon: 'success', title: 'Tercatat', timer: 1000, showConfirmButton: false, customClass: { popup: getSwalClass() } });
      } catch (e) {
        showActionError(e);
      }
    }
  }

  Object.assign(root, {
    renderDebtLists,
    bindDebtCardActions,
    manageDebtEntity,
    transactDebt
  });
})(typeof window !== 'undefined' ? window : globalThis);
