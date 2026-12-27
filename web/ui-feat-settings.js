/* global DB, Swal, callServer, escapeHtmlJS, escapeAttrJS, formatRupiah, parseFormattedNominal, bindNominalInputs, getSwalClass, showActionError, localToday, t */
/* ============================================================
   SPRINT 1 UX (v3.20.34) FASE 2 — VIEW PENGATURAN
   & SPRINT 3 (v3.20.50) — SHARED WORKSPACES RLS
   ============================================================ */
(function (root) {
  'use strict';

  // Menampilkan nama dompet utama saat ini di baris "Dompet Utama"
  // view Pengaturan ("— nama" bila sudah diatur). Dipanggil dari
  // renderAll (web/ui-shell.js) dan dari openPrimaryWalletPicker
  // sesudah pilihan disimpan.
  function renderSettingsPrimaryWallet() {
    const el = document.getElementById('settingsPrimaryWalletName');
    if (!el) return;
    const id = (DB && DB.primaryBankWalletId) || '';
    const w = id && (DB.wallets || []).find((x) => x.id === id);
    el.textContent = w ? ' — ' + w.name : '';
  }

  function wsRoleBadge(role) {
    if (role === 'owner') return '<span class="px-2 py-0.5 rounded-full text-xs font-bold bg-brand/10 text-brand dark:text-brand-ink">Owner</span>';
    if (role === 'editor') return '<span class="px-2 py-0.5 rounded-full text-xs font-bold bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">Editor</span>';
    return '<span class="px-2 py-0.5 rounded-full text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">Viewer</span>';
  }

  async function createSharedWorkspaceUI() {
    const res = await Swal.fire({
      title: 'Buat Workspace Bersama',
      html: `<div class="text-left"><label for="ws-name-inp" class="block text-xs font-semibold mb-1.5">Nama Workspace</label><input id="ws-name-inp" type="text" maxlength="80" placeholder="Mis: Kas Rumah Tangga" class="swal2-input" style="margin:0;width:100%"></div>`,
      showCancelButton: true,
      confirmButtonText: t('btn.simpan'),
      cancelButtonText: t('btn.batal'),
      customClass: { popup: getSwalClass() },
      preConfirm: () => {
        const name = (document.getElementById('ws-name-inp').value || '').trim();
        if (!name) { Swal.showValidationMessage('Nama workspace wajib diisi.'); return false; }
        return name;
      }
    });
    if (!res.isConfirmed || !res.value) return;
    try {
      await callServer('api_createWorkspace', res.value);
      await openSharedWorkspacesModal();
    } catch (e) {
      showActionError(e);
    }
  }

  async function joinSharedWorkspaceUI() {
    const res = await Swal.fire({
      title: 'Gabung Workspace',
      html: `<div class="text-left"><label for="ws-code-inp" class="block text-xs font-semibold mb-1.5">Kode Undangan</label><input id="ws-code-inp" type="text" maxlength="32" placeholder="Contoh: MK-A1B2C3D4E5" class="swal2-input uppercase" style="margin:0;width:100%"></div>`,
      showCancelButton: true,
      confirmButtonText: t('btn.simpan'),
      cancelButtonText: t('btn.batal'),
      customClass: { popup: getSwalClass() },
      preConfirm: () => {
        const code = (document.getElementById('ws-code-inp').value || '').trim().toUpperCase();
        if (!code) { Swal.showValidationMessage('Masukkan kode undangan.'); return false; }
        return code;
      }
    });
    if (!res.isConfirmed || !res.value) return;
    try {
      const joined = await callServer('api_joinWorkspaceByCode', res.value);
      await Swal.fire({
        icon: 'success',
        title: 'Berhasil bergabung',
        text: `${joined.name || 'Workspace'} (${joined.role || 'editor'})`,
        timer: 1500,
        showConfirmButton: false,
        customClass: { popup: getSwalClass() }
      });
      await openSharedWorkspacesModal();
    } catch (e) {
      showActionError(e);
    }
  }

  async function createWorkspaceInviteUI(ws) {
    const res = await Swal.fire({
      title: 'Undang Anggota',
      html: `
        <div class="text-left space-y-2">
          <label for="ws-inv-role" class="block text-xs font-semibold">Peran Anggota Baru</label>
          <select id="ws-inv-role" class="swal2-input" style="margin:0;width:100%">
            <option value="editor">Editor (boleh baca &amp; catat transaksi)</option>
            <option value="viewer">Viewer (hanya lihat)</option>
          </select>
        </div>`,
      showCancelButton: true,
      confirmButtonText: t('btn.simpan'),
      cancelButtonText: t('btn.batal'),
      customClass: { popup: getSwalClass() },
      preConfirm: () => document.getElementById('ws-inv-role').value || 'editor'
    });
    if (!res.isConfirmed) return;
    try {
      const inv = await callServer('api_createWorkspaceInvite', ws.id, res.value);
      const code = String(inv && inv.inviteCode || '');
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function' && code) {
        try { await navigator.clipboard.writeText(code); } catch (_) { /* ignore */ }
      }
      await Swal.fire({
        icon: 'success',
        title: 'Kode Undangan Siap',
        html: `<p class="text-xs text-slate-600 dark:text-slate-300 mb-2">Bagikan kode sekali pakai ini (berlaku 7 hari):</p><p class="text-base font-black tracking-wider px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 select-all">${escapeHtmlJS(code)}</p>`,
        confirmButtonText: t('btn.tutup'),
        customClass: { popup: getSwalClass() }
      });
      await openWorkspaceLedgerModal(ws);
    } catch (e) {
      showActionError(e);
    }
  }

  async function addWorkspaceTxUI(ws) {
    const res = await Swal.fire({
      title: 'Catat di ' + escapeHtmlJS(ws.name),
      html: `
        <div class="text-left space-y-2.5">
          <div class="grid grid-cols-2 gap-2.5">
            <div>
              <label for="wstx-date" class="block text-xs font-semibold mb-1">Tanggal</label>
              <input id="wstx-date" type="date" value="${localToday()}" class="swal2-input" style="margin:0;width:100%">
            </div>
            <div>
              <label for="wstx-type" class="block text-xs font-semibold mb-1">Tipe</label>
              <select id="wstx-type" class="swal2-input" style="margin:0;width:100%">
                <option value="Pengeluaran">Pengeluaran</option>
                <option value="Pemasukan">Pemasukan</option>
              </select>
            </div>
          </div>
          <div>
            <label for="wstx-cat" class="block text-xs font-semibold mb-1">Kategori</label>
            <input id="wstx-cat" type="text" maxlength="80" placeholder="Mis: Belanja Bulanan" class="swal2-input" style="margin:0;width:100%">
          </div>
          <div>
            <label for="wstx-nom" class="block text-xs font-semibold mb-1">Nominal (Rp)</label>
            <input id="wstx-nom" type="text" inputmode="numeric" placeholder="Contoh: 150.000" class="swal2-input tabular-nums" style="margin:0;width:100%">
          </div>
          <div>
            <label for="wstx-note" class="block text-xs font-semibold mb-1">Catatan (opsional)</label>
            <input id="wstx-note" type="text" maxlength="140" class="swal2-input" style="margin:0;width:100%">
          </div>
        </div>`,
      showCancelButton: true,
      confirmButtonText: t('btn.simpan'),
      cancelButtonText: t('btn.batal'),
      customClass: { popup: getSwalClass() },
      didOpen: () => bindNominalInputs(['wstx-nom']),
      preConfirm: () => {
        const tanggal = (document.getElementById('wstx-date').value || '').slice(0, 10);
        const tipe = document.getElementById('wstx-type').value;
        const kategori = (document.getElementById('wstx-cat').value || '').trim();
        const nominal = Math.round(parseFormattedNominal(document.getElementById('wstx-nom').value));
        const keterangan = (document.getElementById('wstx-note').value || '').trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal) || !kategori || !Number.isFinite(nominal) || nominal <= 0) {
          Swal.showValidationMessage('Periksa tanggal, kategori, dan nominal > 0.');
          return false;
        }
        return { tanggal, tipe, kategori, nominal, keterangan };
      }
    });
    if (!res.isConfirmed || !res.value) return;
    try {
      await callServer('api_addWorkspaceTransaction', ws.id, res.value);
      await openWorkspaceLedgerModal(ws);
    } catch (e) {
      showActionError(e);
    }
  }

  function formatWorkspaceMoney(decimal) {
    const parts = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(decimal));
    if (!parts) return '—';
    const integer = new Intl.NumberFormat('id-ID').format(BigInt(parts[2]));
    const fraction = (parts[3] || '').padEnd(2, '0');
    return (parts[1] ? '−' : '') + 'Rp\u00a0' + integer + (fraction === '00' ? '' : ',' + fraction);
  }

  async function closeWorkspaceUI(ws) {
    const result = await Swal.fire({
      icon: 'warning',
      title: 'Tutup Workspace?',
      text: 'Saldo dan histori tetap bisa dibaca anggota. Transaksi baru, perubahan, dan undangan tidak lagi diizinkan. Penutupan tidak dapat dibatalkan lewat aplikasi.',
      showCancelButton: true, confirmButtonText: 'Tutup Workspace', cancelButtonText: t('btn.batal'),
      customClass: { popup: getSwalClass() }
    });
    if (!result.isConfirmed) return openWorkspaceLedgerModal(ws);
    try {
      await callServer('api_archiveWorkspace', ws.id);
      await openSharedWorkspacesModal();
    } catch (e) { showActionError(e); }
  }

  async function transferWorkspaceOwnerUI(ws, members) {
    const options = members.filter((m) => m.role !== 'owner').map((m) =>
      `<option value="${escapeAttrJS(m.userId)}">${escapeHtmlJS(m.displayName)} (${escapeHtmlJS(m.role)})</option>`).join('');
    if (!options) return;
    const result = await Swal.fire({
      title: 'Alihkan Kepemilikan',
      html: `<p class="text-sm mb-3">Anggota yang dipilih akan menjadi owner; peran Anda berubah menjadi editor. Histori transaksi tetap ada.</p><label for="ws-new-owner">Owner baru</label><select id="ws-new-owner" class="swal2-select"><option value="">Pilih anggota</option>${options}</select>`,
      showCancelButton: true, confirmButtonText: 'Alihkan', cancelButtonText: t('btn.batal'),
      customClass: { popup: getSwalClass() },
      preConfirm: () => {
        const value = document.getElementById('ws-new-owner')?.value;
        if (!value) { Swal.showValidationMessage('Pilih anggota aktif lain.'); return false; }
        return value;
      }
    });
    if (!result.isConfirmed) return openWorkspaceLedgerModal(ws);
    try {
      await callServer('api_transferWorkspaceOwner', ws.id, result.value);
      await openSharedWorkspacesModal();
    } catch (e) { showActionError(e); }
  }

  async function openWorkspaceLedgerModal(ws, pages = [null]) {
    try {
      const ledger = await callServer('api_getWorkspaceLedger', ws.id, pages.at(-1));
      const txs = ledger.transactions || [];
      const members = ledger.members || [];
      const invites = ledger.invites || [];
      const canEdit = !ledger.archived && (ledger.role === 'owner' || ledger.role === 'editor');
      const isOwner = !ledger.archived && ledger.role === 'owner';
      const summary = ledger.summary;

      const memberHtml = members.map((m) => `
        <div class="flex items-center justify-between gap-2 py-1.5 text-xs border-b border-slate-100 dark:border-slate-800 last:border-b-0">
          <div class="min-w-0">
            <p class="font-bold text-slate-700 dark:text-slate-200 truncate" title="${escapeAttrJS(m.displayName)}">${escapeHtmlJS(m.displayName)}</p>
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            ${wsRoleBadge(m.role)}
            ${isOwner && m.role !== 'owner' ? `<button type="button" data-ws-rm-member="${escapeAttrJS(m.userId)}" class="px-2 py-1 rounded-lg bg-rose-50 dark:bg-rose-500/15 text-rose-600 dark:text-rose-400 font-bold hover:bg-rose-100">Hapus</button>` : ''}
          </div>
        </div>`).join('');

      const inviteHtml = isOwner && invites.length
        ? `<div class="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 text-xs space-y-1">
            <p class="font-bold text-slate-500 dark:text-slate-400 uppercase">Kode Undangan Aktif</p>
            ${invites.map((inv) => `<p class="font-mono font-bold text-slate-800 dark:text-white">${escapeHtmlJS(inv.inviteCode)} <span class="text-slate-500 dark:text-slate-400">(${escapeHtmlJS(inv.role)})</span></p>`).join('')}
          </div>`
        : '';

      const txHtml = txs.length
        ? txs.map((tx) => `
            <div class="flex items-center justify-between gap-2 py-2 border-b border-slate-100 dark:border-slate-800 text-xs">
              <div class="min-w-0">
                <p class="font-bold text-slate-700 dark:text-slate-200 truncate" title="${escapeAttrJS(tx.kategori)}">${escapeHtmlJS(tx.kategori)}</p>
                <p class="text-slate-500 dark:text-slate-400 truncate tabular-nums">${escapeHtmlJS(tx.tanggal)}${tx.keterangan ? ' · ' + escapeHtmlJS(tx.keterangan) : ''}</p>
              </div>
              <div class="flex items-center gap-1.5 shrink-0">
                <span class="font-black tabular-nums ${tx.tipe === 'Pemasukan' ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}">${tx.tipe === 'Pemasukan' ? '+' : '-'}${formatWorkspaceMoney(tx.nominal)}</span>
                ${canEdit ? `<button type="button" data-ws-del-tx="${escapeAttrJS(tx.id)}" aria-label="Hapus transaksi" class="w-7 h-7 rounded-lg bg-rose-50 dark:bg-rose-500/15 text-rose-600 dark:text-rose-400 flex items-center justify-center"><i class="ph ph-trash" aria-hidden="true"></i></button>` : ''}
              </div>
            </div>`).join('')
        : '<p class="text-xs text-slate-500 dark:text-slate-400 py-3 text-center">Belum ada transaksi di workspace ini.</p>';

      const res = await Swal.fire({
        title: escapeHtmlJS(ws.name),
        html: `
          <div class="text-left space-y-3">
            ${ledger.archived ? '<p class="text-sm text-slate-600 dark:text-slate-300">Workspace ditutup. Histori tetap tersedia dalam mode baca saja.</p>' : ''}
            <p class="text-xs font-bold text-slate-600 dark:text-slate-300">Ringkasan semua transaksi (${escapeHtmlJS(String(summary.count))})</p>
            <div class="grid grid-cols-3 gap-2 text-xs tabular-nums">
              <div class="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-500/10"><p class="text-emerald-700 dark:text-emerald-400 font-bold">Masuk</p><p class="font-black text-emerald-700 dark:text-emerald-300">${formatWorkspaceMoney(summary.income)}</p></div>
              <div class="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-500/10"><p class="text-rose-600 dark:text-rose-400 font-bold">Keluar</p><p class="font-black text-rose-600 dark:text-rose-300">${formatWorkspaceMoney(summary.expense)}</p></div>
              <div class="p-2.5 rounded-xl bg-brand/10"><p class="text-brand dark:text-brand-ink font-bold">Saldo</p><p class="font-black text-brand dark:text-brand-ink">${formatWorkspaceMoney(summary.net)}</p></div>
            </div>
            <div class="flex flex-wrap gap-2">
              ${canEdit ? '<button type="button" id="ws-btn-add-tx" class="min-h-10 px-3 py-1.5 rounded-xl bg-brand text-white text-xs font-bold">+ Catat Transaksi</button>' : ''}
              ${isOwner ? '<button type="button" id="ws-btn-invite" class="min-h-10 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold">+ Undang Anggota</button>' : ''}
              ${isOwner ? '<button type="button" id="ws-btn-close-ws" class="min-h-10 px-3 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-500/15 text-rose-600 dark:text-rose-400 text-xs font-bold">Tutup Workspace</button>' : ''}
              ${isOwner && members.some((m) => m.role !== 'owner') ? '<button type="button" id="ws-btn-transfer-owner" class="min-h-10 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold">Alihkan Owner</button>' : ''}
            </div>
            ${inviteHtml}
            <div>
              <p class="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase mb-1">Anggota (${members.length})</p>
              <div class="max-h-36 overflow-y-auto px-2.5 rounded-xl border border-slate-200/80 dark:border-slate-800">${memberHtml}</div>
            </div>
            <div>
              <p class="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase mb-1">Histori transaksi · Halaman ${pages.length}</p>
              <div class="max-h-48 overflow-y-auto pr-1">${txHtml}</div>
              <div class="flex gap-2 justify-between">
                ${pages.length > 1 ? '<button type="button" id="ws-btn-prev" class="min-h-10 text-sm font-semibold">Sebelumnya</button>' : ''}
                ${ledger.nextCursor ? '<button type="button" id="ws-btn-next" class="min-h-10 text-sm font-semibold">Berikutnya</button>' : ''}
              </div>
            </div>
          </div>`,
        showConfirmButton: true,
        confirmButtonText: t('btn.tutup'),
        customClass: { popup: getSwalClass() },
        didOpen: () => {
          document.getElementById('ws-btn-add-tx')?.addEventListener('click', () => addWorkspaceTxUI(ws));
          document.getElementById('ws-btn-invite')?.addEventListener('click', () => createWorkspaceInviteUI(ws));
          document.getElementById('ws-btn-close-ws')?.addEventListener('click', () => closeWorkspaceUI(ws));
          document.getElementById('ws-btn-transfer-owner')?.addEventListener('click', () => transferWorkspaceOwnerUI(ws, members));
          document.getElementById('ws-btn-prev')?.addEventListener('click', () => openWorkspaceLedgerModal(ws, pages.slice(0, -1)));
          document.getElementById('ws-btn-next')?.addEventListener('click', () => openWorkspaceLedgerModal(ws, [...pages, ledger.nextCursor]));
          document.querySelectorAll('[data-ws-del-tx]').forEach((btn) => {
            btn.addEventListener('click', async () => {
              try {
                await callServer('api_deleteWorkspaceTransaction', ws.id, btn.dataset.wsDelTx);
                await openWorkspaceLedgerModal(ws);
              } catch (e) { showActionError(e); }
            });
          });
          document.querySelectorAll('[data-ws-rm-member]').forEach((btn) => {
            btn.addEventListener('click', async () => {
              try {
                await callServer('api_removeWorkspaceMember', ws.id, btn.dataset.wsRmMember);
                await openWorkspaceLedgerModal(ws);
              } catch (e) { showActionError(e); }
            });
          });
        }
      });
      void res;
    } catch (e) {
      showActionError(e);
    }
  }

  async function openSharedWorkspacesModal() {
    try {
      const data = await callServer('api_getWorkspaces');
      const list = (data && data.workspaces) || [];
      const migrationHint = (data && data.migrationNeeded)
        ? '<p class="text-xs text-amber-700 dark:text-amber-300 px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-700/60">Workspace Bersama belum tersedia sampai server diperbarui.</p>'
        : '';
      const listHtml = list.length
        ? list.map((w) => `
            <button type="button" data-ws-open="${escapeAttrJS(w.id)}" class="w-full p-3 rounded-2xl border border-slate-200 dark:border-slate-800 hover:border-brand text-left flex items-center justify-between gap-3 transition-colors">
              <span class="min-w-0">
                <span class="block text-sm font-bold text-slate-800 dark:text-white truncate">${escapeHtmlJS(w.name)}</span>
                <span class="block text-xs text-slate-500 dark:text-slate-400">${w.archived ? 'Ditutup · baca saja' : 'Klik untuk buka kas bersama'}</span>
              </span>
              ${wsRoleBadge(w.role)}
            </button>`).join('')
        : '<p class="text-xs text-slate-500 dark:text-slate-400 py-4 text-center">Belum ada workspace bersama. Buat baru atau gabung via kode undangan.</p>';

      await Swal.fire({
        title: 'Workspace Bersama',
        html: `
          <div class="text-left space-y-3">
            ${migrationHint}
            ${data?.migrationNeeded ? '' : `<div class="grid grid-cols-2 gap-2">
              <button type="button" id="ws-create-btn" class="min-h-10 px-3 py-2 rounded-xl bg-brand text-white text-xs font-bold">+ Buat Baru</button>
              <button type="button" id="ws-join-btn" class="min-h-10 px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold">Gabung Kode</button>
            </div>`}
            <div class="space-y-2 max-h-64 overflow-y-auto">${listHtml}</div>
          </div>`,
        showConfirmButton: true,
        confirmButtonText: t('btn.tutup'),
        customClass: { popup: getSwalClass() },
        didOpen: () => {
          document.getElementById('ws-create-btn')?.addEventListener('click', createSharedWorkspaceUI);
          document.getElementById('ws-join-btn')?.addEventListener('click', joinSharedWorkspaceUI);
          document.querySelectorAll('[data-ws-open]').forEach((btn) => {
            btn.addEventListener('click', () => {
              const target = list.find((w) => String(w.id) === String(btn.dataset.wsOpen));
              if (target) openWorkspaceLedgerModal(target);
            });
          });
        }
      });
    } catch (e) {
      showActionError(e);
    }
  }

  Object.assign(root, {
    renderSettingsPrimaryWallet,
    openSharedWorkspacesModal,
    openWorkspaceLedgerModal,
    createSharedWorkspaceUI,
    joinSharedWorkspaceUI
  });
})(typeof window !== 'undefined' ? window : globalThis);
