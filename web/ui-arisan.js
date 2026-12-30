// @depends-on: error-messages.js, finance-pro.js, ui-state.js, ui-wallets.js
/* global DB, Swal, callServer, refreshFromServer, formatRupiah, escapeHtmlJS, renderHtml, getSwalClass, showActionError, walletOptions, localToday, parseFormattedNominal, bindNominalInputs, formatNominalInputValue, t, mkActionAttrs */
/* ============================================================
   PELACAK ARISAN — v3.40, modul lazy halaman Utang

   Data: setting 'arisanGroups' { [groupId]: grup } (validasi ketat
   FinancePro.normalizeArisanGroups, simpan PATCH per grup lewat
   api_saveArisanGroups). Urutan anggota = urutan giliran; putaran
   ke-i jatuh ke anggota ke-i kecuali penerimanya diganti (kocok).
   Jumlah putaran = jumlah anggota.

   Modul ini TIDAK PERNAH mencatat transaksi sendiri. Tombol "Catat
   iuranku" / "Catat dapat arisan" membuka konfirmasi dengan pilihan
   dompet; transaksi baru dikirim sesudah pengguna menekan Simpan.
   ============================================================ */
(function (root) {
  'use strict';

  const isNode = typeof module !== 'undefined' && module.exports && typeof require === 'function';
  const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
  const CATEGORY = 'Arisan';

  const tr = (key) => (typeof t === 'function' ? t(key) : key);
  const esc = (s) => (typeof escapeHtmlJS === 'function' ? escapeHtmlJS(s) : String(s == null ? '' : s));
  const rp = (n) => (typeof formatRupiah === 'function'
    ? formatRupiah(Math.round(Number(n) || 0)).replace(',00', '')
    : 'Rp ' + Math.round(Number(n) || 0));
  // Isi {kunci} di semua kemunculan; split/join supaya nama grup/anggota
  // berisi "$&" tidak ditafsir sebagai pola String.replace.
  const fill = (key, vars) => Object.keys(vars || {}).reduce(
    (s, k) => s.split('{' + k + '}').join(String(vars[k])), tr(key));

  function pad2(n) { return String(n).padStart(2, '0'); }
  function daysIn(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }

  function roundCount(group) { return group && Array.isArray(group.members) ? group.members.length : 0; }

  // Tanggal putaran ke-i (1-based). Bulanan: bulan mulai + (i-1),
  // tanggal di-clamp ke akhir bulan. Per tanggal: dates[i-1].
  function roundDate(group, i) {
    if (!group || i < 1 || i > roundCount(group)) return '';
    if (group.schedule === 'dates') return Array.isArray(group.dates) ? String(group.dates[i - 1] || '') : '';
    const m = /^(\d{4})-(\d{2})$/.exec(String(group.startMonth || ''));
    const day = Number(group.dayOfMonth);
    if (!m || !Number.isInteger(day)) return '';
    const idx = Number(m[1]) * 12 + Number(m[2]) - 1 + (i - 1);
    const y = Math.floor(idx / 12);
    const mo = (idx % 12) + 1;
    return y + '-' + pad2(mo) + '-' + pad2(Math.min(day, daysIn(y, mo)));
  }

  function memberById(group, id) {
    return (group && Array.isArray(group.members) ? group.members : []).find((m) => m.id === id) || null;
  }

  function roundRecipient(group, i) {
    const r = group && group.rounds ? group.rounds[String(i)] : null;
    if (r && r.recipientId) return memberById(group, r.recipientId);
    return group && Array.isArray(group.members) ? group.members[i - 1] || null : null;
  }

  function roundPaidIds(group, i) {
    const r = group && group.rounds ? group.rounds[String(i)] : null;
    return r && Array.isArray(r.paidIds) ? r.paidIds.slice() : [];
  }

  // Putaran yang perlu diperhatikan: putaran PERTAMA yang belum lunas
  // semua (siapa pun yang belum setor tetap terlihat walau tanggalnya
  // lewat). Semua lunas = selesai (null).
  function currentRound(group) {
    const n = roundCount(group);
    for (let i = 1; i <= n; i += 1) {
      if (roundPaidIds(group, i).length < n) return i;
    }
    return null;
  }

  // Transaksi arisan yang SUDAH dicatat untuk putaran i (dari keterangan
  // bentukan contributionTransaction/payoutTransaction). Dipakai supaya
  // iuran/dapat arisan tidak tercatat dua kali, termasuk bila tanda
  // lunas gagal tersimpan sesudah transaksinya tercatat (F2).
  function findRecordedArisanTx(transactions, group, i, kind) {
    const isPayout = kind === 'payout';
    const note = (isPayout ? 'Dapat arisan ' : 'Iuran arisan ') + group.name + ' putaran ' + i;
    const tipe = isPayout ? 'Pemasukan' : 'Pengeluaran';
    return (Array.isArray(transactions) ? transactions : []).find((tx) => tx && tx.tipe === tipe
      && String(tx.kategori || '').trim() === CATEGORY && String(tx.keterangan || '').trim().replace(/ \[Offline Queue\]$/, '') === note) || null;
  }

  function groupSummary(group, today, transactions) {
    const n = roundCount(group);
    const i = currentRound(group);
    const todayIso = ISO_DAY.test(String(today || '')) ? String(today).slice(0, 10) : '';
    if (!i) return { rounds: n, done: true, pot: (Number(group.contribution) || 0) * n };
    const date = roundDate(group, i);
    const paid = roundPaidIds(group, i);
    const recipient = roundRecipient(group, i);
    return {
      rounds: n,
      done: false,
      index: i,
      date,
      late: Boolean(todayIso && date && date < todayIso),
      recipient,
      paidCount: paid.length,
      mePaid: Boolean(group.meId && paid.indexOf(group.meId) !== -1),
      meIsRecipient: Boolean(group.meId && recipient && recipient.id === group.meId),
      pot: (Number(group.contribution) || 0) * n,
      contributionTx: findRecordedArisanTx(transactions, group, i, 'contribution'),
      payoutTx: findRecordedArisanTx(transactions, group, i, 'payout')
    };
  }

  // Delta per putaran antara grup saat dibaca dan draf modal Putaran
  // (F4): hanya yang benar-benar berubah yang dikirim, digabung server.
  function roundDeltas(orig, draft) {
    const out = [];
    for (let i = 1; i <= roundCount(orig); i += 1) {
      const before = new Set(roundPaidIds(orig, i));
      const after = new Set(roundPaidIds(draft, i));
      const recBefore = (orig.rounds && orig.rounds[String(i)] && orig.rounds[String(i)].recipientId) || null;
      const recAfter = (draft.rounds && draft.rounds[String(i)] && draft.rounds[String(i)].recipientId) || null;
      const delta = { index: i };
      if (recBefore !== recAfter) delta.recipientId = recAfter;
      const addPaid = Array.from(after).filter((id) => !before.has(id));
      const removePaid = Array.from(before).filter((id) => !after.has(id));
      if (addPaid.length) delta.addPaid = addPaid;
      if (removePaid.length) delta.removePaid = removePaid;
      if (Object.keys(delta).length > 1) out.push(delta);
    }
    return out;
  }

  // Anggota dari daftar nama (urut giliran). Nama yang sama dengan
  // anggota lama memakai id lama (status bayar ikut), nama baru dapat
  // id baru m<N>. Putaran yang merujuk anggota terhapus dibersihkan.
  function membersFromNames(names, previous) {
    const prev = Array.isArray(previous) ? previous : [];
    const used = new Set();
    let maxNum = 0;
    prev.forEach((m) => { const mm = /^m(\d+)$/.exec(m.id); if (mm) maxNum = Math.max(maxNum, Number(mm[1])); });
    return names.map((raw) => {
      const name = String(raw || '').replace(/\s+/g, ' ').trim();
      const reuse = prev.find((m) => !used.has(m.id) && m.name.toLocaleLowerCase() === name.toLocaleLowerCase());
      if (reuse) { used.add(reuse.id); return { id: reuse.id, name }; }
      maxNum += 1;
      const id = 'm' + maxNum;
      used.add(id);
      return { id, name };
    });
  }

  function pruneRounds(rounds, members) {
    const ids = new Set(members.map((m) => m.id));
    const out = {};
    Object.keys(rounds || {}).forEach((key) => {
      const idx = Number(key);
      if (!Number.isInteger(idx) || idx < 1 || idx > members.length) return;
      const r = rounds[key] || {};
      const next = {};
      if (r.recipientId && ids.has(r.recipientId)) next.recipientId = r.recipientId;
      const paid = (Array.isArray(r.paidIds) ? r.paidIds : []).filter((id) => ids.has(id));
      if (paid.length) next.paidIds = paid;
      if (Object.keys(next).length) out[String(idx)] = next;
    });
    return out;
  }

  // Susun grup dari isian form. Validasi akhir tetap
  // FinancePro.normalizeArisanPatch (aturan simpan yang sama dengan server).
  function buildGroupFromForm(input, previous) {
    const f = input || {};
    const names = String(f.membersText || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    const members = membersFromNames(names, previous && previous.members);
    const group = {
      name: String(f.name || '').trim(),
      contribution: Math.round(Number(f.contribution) || 0),
      schedule: f.schedule === 'dates' ? 'dates' : 'monthly',
      members
    };
    if (group.schedule === 'monthly') {
      group.dayOfMonth = Math.trunc(Number(f.dayOfMonth) || 0);
      group.startMonth = String(f.startMonth || '');
    } else {
      group.dates = String(f.datesText || '').split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean);
    }
    const meName = String(f.meName || '').trim().toLocaleLowerCase();
    if (meName) {
      const me = members.find((m) => m.name.toLocaleLowerCase() === meName);
      if (me) group.meId = me.id;
    }
    const rounds = pruneRounds(previous && previous.rounds, members);
    if (Object.keys(rounds).length) group.rounds = rounds;
    return group;
  }

  function newGroupId(now, rand) {
    const stamp = Math.max(0, Math.trunc(Number(now) || 0)).toString(36);
    const tail = Math.floor((Number(rand) || 0) * 1679616).toString(36).padStart(4, '0');
    return 'ag-' + stamp + tail;
  }

  // Bentuk transaksi dari tombol catat (BELUM dikirim; UI
  // mengirimnya hanya sesudah konfirmasi).
  function contributionTransaction(group, i, walletId, tanggal, nominal) {
    return {
      tanggal, tipe: 'Pengeluaran', kategori: CATEGORY, nominal: Math.round(Number(nominal) || 0),
      keterangan: 'Iuran arisan ' + group.name + ' putaran ' + i, walletId: String(walletId || '')
    };
  }
  function payoutTransaction(group, i, walletId, tanggal, nominal) {
    return {
      tanggal, tipe: 'Pemasukan', kategori: CATEGORY, nominal: Math.round(Number(nominal) || 0),
      keterangan: 'Dapat arisan ' + group.name + ' putaran ' + i, walletId: String(walletId || '')
    };
  }

  // Tandai satu anggota sudah/belum bayar pada putaran i (grup baru,
  // grup asli tidak diubah).
  function withPaid(group, i, memberId, paid) {
    const next = JSON.parse(JSON.stringify(group));
    const key = String(i);
    const rounds = next.rounds || {};
    const r = rounds[key] || {};
    const set = new Set(Array.isArray(r.paidIds) ? r.paidIds : []);
    if (paid) set.add(memberId); else set.delete(memberId);
    const ordered = next.members.map((m) => m.id).filter((id) => set.has(id));
    const round = {};
    if (r.recipientId) round.recipientId = r.recipientId;
    if (ordered.length) round.paidIds = ordered;
    if (Object.keys(round).length) rounds[key] = round; else delete rounds[key];
    if (Object.keys(rounds).length) next.rounds = rounds; else delete next.rounds;
    return next;
  }

  /* ---------------------------- UI ---------------------------- */

  function groupsNow() { return (typeof DB !== 'undefined' && DB.arisanGroups && typeof DB.arisanGroups === 'object') ? DB.arisanGroups : {}; }
  function todayNow() {
    if (typeof localToday === 'function') return localToday();
    const d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function swalCls(sensitive) {
    const base = typeof getSwalClass === 'function' ? getSwalClass() : '';
    return (base + (sensitive ? ' mk-sensitive-swal' : '')).trim();
  }
  function fmtDate(iso) {
    if (!ISO_DAY.test(String(iso || ''))) return '';
    const [y, m, d] = iso.split('-').map(Number);
    const loc = typeof localStorage !== 'undefined' && localStorage.getItem('lang') === 'en' ? 'en-GB' : 'id-ID';
    return new Intl.DateTimeFormat(loc, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d)));
  }
  function scheduleLabel(group) {
    if (group.schedule === 'dates') return tr('arisan.schedule_dates');
    return fill('arisan.schedule_monthly_day', { day: group.dayOfMonth });
  }

  function buildGroupCard(id, group) {
    const s = groupSummary(group, todayNow(), (typeof DB !== 'undefined' && DB.transactions) || []);
    const pct = s.done ? 100 : Math.round((s.paidCount / s.rounds) * 100);
    const status = s.done
      ? `<p class="mt-3 text-sm font-bold text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5"><i class="ph ph-check-circle text-base" aria-hidden="true"></i>${esc(tr('arisan.done'))}</p>`
      : `<div class="mt-3 space-y-1.5">
          <p class="text-xs font-bold text-slate-700 dark:text-slate-200">${esc(fill('arisan.round_of', { i: s.index, n: s.rounds }))}${s.date ? ' · <span class="tabular-nums ' + (s.late ? 'text-rose-700 dark:text-rose-300' : '') + '">' + esc(fmtDate(s.date)) + '</span>' : ''}</p>
          <p class="text-sm font-semibold text-slate-800 dark:text-white truncate">${esc(fill('arisan.recipient', { name: s.recipient ? s.recipient.name : '-' }))}</p>
          <div class="flex items-center gap-2">
            <div class="flex-1 h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden" role="progressbar" aria-valuemin="0" aria-valuemax="${s.rounds}" aria-valuenow="${s.paidCount}" aria-label="${esc(tr('arisan.paid_progress'))}"><div class="h-full rounded-full bg-teal-600 dark:bg-teal-400" style="width:${pct}%"></div></div>
            <span class="text-xs font-bold tabular-nums text-slate-600 dark:text-slate-300 shrink-0">${esc(fill('arisan.paid_count', { paid: s.paidCount, total: s.rounds }))}</span>
          </div>
          ${group.meId ? `<p class="text-xs font-semibold ${s.mePaid ? 'text-emerald-700 dark:text-emerald-300' : 'text-amber-800 dark:text-amber-200'}">${esc(tr(s.mePaid ? 'arisan.me_paid' : 'arisan.me_unpaid'))}</p>` : `<p class="text-xs text-slate-500 dark:text-slate-400">${esc(tr('arisan.me_hint'))}</p>`}
        </div>`;
    // Iuran putaran ini sudah tercatat tapi tanda setor belum tersimpan:
    // tombol catat diganti "tandai setor" (tidak bisa tercatat dua kali).
    let mineBtn = '';
    if (!s.mePaid && s.contributionTx) {
      mineBtn = `<button type="button" ${mkActionAttrs('arisanMarkMePaid', [id])} class="min-h-11 px-3 py-2 rounded-xl border border-teal-200 dark:border-teal-500/30 text-teal-800 dark:text-teal-200 text-xs font-bold hover:bg-teal-50 dark:hover:bg-teal-500/10 transition-colors">${esc(tr('arisan.mark_me_paid'))}</button>`;
    } else if (!s.mePaid) {
      mineBtn = `<button type="button" ${mkActionAttrs('arisanRecordContribution', [id])} class="min-h-11 px-3 py-2 rounded-xl border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs font-bold hover:bg-rose-50 dark:hover:bg-rose-500/10 transition-colors">${esc(tr('arisan.record_mine'))}</button>`;
    }
    const payoutBtn = s.meIsRecipient && !s.payoutTx
      ? `<button type="button" ${mkActionAttrs('arisanRecordPayout', [id])} class="min-h-11 px-3 py-2 rounded-xl border border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-300 text-xs font-bold hover:bg-emerald-50 dark:hover:bg-emerald-500/10 transition-colors">${esc(tr('arisan.record_payout'))}</button>`
      : '';
    const recordedNote = !s.done && (s.contributionTx || s.payoutTx)
      ? `<p class="mt-2 text-xs font-semibold text-slate-600 dark:text-slate-300">${esc([s.contributionTx ? fill('arisan.contribution_recorded', { date: fmtDate(String(s.contributionTx.tanggal || '').slice(0, 10)) }) : '', s.payoutTx ? fill('arisan.payout_recorded', { date: fmtDate(String(s.payoutTx.tanggal || '').slice(0, 10)) }) : ''].filter(Boolean).join(' · '))}</p>`
      : '';
    const recordBtns = !s.done && group.meId && (mineBtn || payoutBtn)
      ? `<div class="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2">${mineBtn}${payoutBtn}</div>${recordedNote}`
      : (!s.done && group.meId ? recordedNote : '');
    return `
      <article class="p-4 sm:p-5 rounded-2xl border border-teal-100 dark:border-teal-500/20 bg-gradient-to-br from-teal-50/80 via-white to-white dark:from-teal-500/10 dark:via-slate-900 dark:to-slate-900">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <p class="font-bold text-slate-800 dark:text-white truncate" title="${esc(group.name)}">${esc(group.name)}</p>
            <p class="text-xs font-semibold text-slate-600 dark:text-slate-300 tabular-nums"><span class="mk-privacy-target">${esc(fill('arisan.per_round', { amount: rp(group.contribution) }))}</span> · ${esc(scheduleLabel(group))} · ${esc(fill('arisan.members_count', { n: s.rounds }))}</p>
          </div>
          <div class="flex gap-1 shrink-0">
            <button type="button" ${mkActionAttrs('openArisanEditor', [id])} aria-label="${esc(tr('arisan.edit') + ': ' + group.name)}" title="${esc(tr('arisan.edit'))}" class="w-11 h-11 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center transition-colors"><i class="ph ph-pencil-simple text-lg" aria-hidden="true"></i></button>
            <button type="button" ${mkActionAttrs('deleteArisanGroup', [id])} aria-label="${esc(tr('arisan.delete') + ': ' + group.name)}" title="${esc(tr('arisan.delete'))}" class="w-11 h-11 rounded-xl text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 flex items-center justify-center transition-colors"><i class="ph ph-trash text-lg" aria-hidden="true"></i></button>
          </div>
        </div>
        ${status}
        <button type="button" ${mkActionAttrs('openArisanRound', [id])} class="mt-3 w-full min-h-11 px-3 py-2 rounded-xl bg-teal-700 text-white text-xs font-bold hover:bg-teal-800 transition-colors inline-flex items-center justify-center gap-1.5"><i class="ph ph-list-bullets text-sm" aria-hidden="true"></i>${esc(tr('arisan.open_round'))}</button>
        ${recordBtns}
      </article>`;
  }

  function renderArisanPanel() {
    if (typeof document === 'undefined') return;
    const list = document.getElementById('arisanList');
    const empty = document.getElementById('arisanEmpty');
    if (!list) return;
    const groups = groupsNow();
    const ids = Object.keys(groups);
    if (!ids.length) {
      if (empty) empty.classList.remove('hide');
      list.textContent = '';
      return;
    }
    if (empty) empty.classList.add('hide');
    renderHtml(list, ids.map((id) => buildGroupCard(id, groups[id])).join(''));
  }

  function isArisanConflict(e) { return Boolean(e && e.code === 'MK_ARISAN_CONFLICT'); }

  // Konflik (F4): grup sudah diubah perangkat lain. Tampilan disegarkan
  // dari peta terkini yang dibawa error (fallback muat ulang penuh),
  // lalu pengguna diminta mencoba lagi di atas data baru.
  async function handleArisanConflict(e) {
    if (e && e.arisanGroups && typeof e.arisanGroups === 'object') DB.arisanGroups = e.arisanGroups;
    else if (typeof callServer === 'function' && typeof refreshFromServer === 'function') {
      try { await refreshFromServer(await callServer('getInitialData')); } catch (_) { /* pesan tetap tampil */ }
    }
    renderArisanPanel();
    await Swal.fire({ icon: 'warning', title: esc(tr('arisan.conflict_title')), text: tr('arisan.conflict_text'), confirmButtonText: esc(tr('btn.tutup')), customClass: { popup: swalCls(false) } });
  }

  async function saveGroupPatch(patch) {
    const saved = await callServer('api_saveArisanGroups', patch);
    if (saved && saved.arisanGroups && typeof saved.arisanGroups === 'object') DB.arisanGroups = saved.arisanGroups;
    renderArisanPanel();
    return saved;
  }

  // Simpan dengan penanganan konflik + error biasa; true bila tersimpan.
  async function saveGroupPatchUi(patch) {
    try {
      await saveGroupPatch(patch);
      return true;
    } catch (e) {
      if (isArisanConflict(e)) await handleArisanConflict(e);
      else if (typeof showActionError === 'function') showActionError(e);
      return false;
    }
  }

  function groupBaseHash(group) {
    const fp = root.FinancePro;
    return group && fp && typeof fp.arisanGroupHash === 'function' ? fp.arisanGroupHash(group) : null;
  }

  function currentMonthIso() { return todayNow().slice(0, 7); }

  async function openArisanEditor(groupId) {
    const existingId = typeof groupId === 'string' && groupsNow()[groupId] ? groupId : '';
    const g = existingId ? groupsNow()[existingId] : null;
    const me = g && g.meId ? (memberById(g, g.meId) || {}).name || '' : '';
    const res = await Swal.fire({
      title: esc(tr(existingId ? 'arisan.edit_title' : 'arisan.add')),
      html: `<div class="text-left space-y-3">
        <div><label for="ar-name" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">${esc(tr('arisan.name'))}</label><input id="ar-name" class="swal2-input" style="margin:0.35rem 0 0;width:100%" maxlength="60" placeholder="${esc(tr('arisan.name_ph'))}" value="${esc(g ? g.name : '')}"></div>
        <div><label for="ar-contrib" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">${esc(tr('arisan.contribution'))}</label><input id="ar-contrib" type="text" inputmode="numeric" class="swal2-input tabular-nums" style="margin:0.35rem 0 0;width:100%" placeholder="200.000" value="${esc(g && typeof formatNominalInputValue === 'function' ? formatNominalInputValue(g.contribution) : '')}"></div>
        <div><label for="ar-schedule" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">${esc(tr('arisan.schedule'))}</label>
          <select id="ar-schedule" class="swal2-input" style="margin:0.35rem 0 0;width:100%">
            <option value="monthly" ${!g || g.schedule === 'monthly' ? 'selected' : ''}>${esc(tr('arisan.schedule_monthly'))}</option>
            <option value="dates" ${g && g.schedule === 'dates' ? 'selected' : ''}>${esc(tr('arisan.schedule_dates'))}</option>
          </select></div>
        <div id="ar-monthly" class="grid grid-cols-2 gap-2">
          <div><label for="ar-day" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">${esc(tr('arisan.day'))}</label><input id="ar-day" type="number" min="1" max="31" class="swal2-input tabular-nums" style="margin:0.35rem 0 0;width:100%" value="${esc(g && g.dayOfMonth ? g.dayOfMonth : '10')}"></div>
          <div><label for="ar-start" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">${esc(tr('arisan.start_month'))}</label><input id="ar-start" type="month" class="swal2-input" style="margin:0.35rem 0 0;width:100%" value="${esc(g && g.startMonth ? g.startMonth : currentMonthIso())}"></div>
        </div>
        <div id="ar-dates-wrap"><label for="ar-dates" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">${esc(tr('arisan.dates'))}</label><textarea id="ar-dates" rows="3" class="swal2-textarea tabular-nums" style="margin:0.35rem 0 0;width:100%" placeholder="2027-01-10&#10;2027-02-14">${esc(g && Array.isArray(g.dates) ? g.dates.join('\n') : '')}</textarea><p class="text-xs text-slate-500 dark:text-slate-400 mt-1">${esc(tr('arisan.dates_hint'))}</p></div>
        <div><label for="ar-members" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">${esc(tr('arisan.members'))}</label><textarea id="ar-members" rows="5" class="swal2-textarea" style="margin:0.35rem 0 0;width:100%" placeholder="Budi&#10;Siti&#10;Saya">${esc(g ? g.members.map((m) => m.name).join('\n') : '')}</textarea><p class="text-xs text-slate-500 dark:text-slate-400 mt-1">${esc(tr('arisan.members_hint'))}</p></div>
        <div><label for="ar-me" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">${esc(tr('arisan.me'))}</label><select id="ar-me" class="swal2-input" style="margin:0.35rem 0 0;width:100%"></select></div>
      </div>`,
      showCancelButton: true,
      confirmButtonText: esc(tr('btn.simpan')),
      cancelButtonText: esc(tr('btn.batal')),
      customClass: { popup: swalCls(true) },
      didOpen: () => {
        if (typeof bindNominalInputs === 'function') bindNominalInputs(['ar-contrib']);
        const sched = document.getElementById('ar-schedule');
        const syncSched = () => {
          const dates = sched && sched.value === 'dates';
          const mon = document.getElementById('ar-monthly');
          const dw = document.getElementById('ar-dates-wrap');
          if (mon) mon.classList.toggle('hide', dates);
          if (dw) dw.classList.toggle('hide', !dates);
        };
        const meSel = document.getElementById('ar-me');
        const membersEl = document.getElementById('ar-members');
        const syncMe = () => {
          if (!meSel || !membersEl) return;
          const keep = meSel.value || me;
          const names = membersEl.value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
          const nodes = [];
          const none = document.createElement('option');
          none.value = '';
          none.textContent = tr('arisan.me_none');
          nodes.push(none);
          names.forEach((n) => {
            const opt = document.createElement('option');
            opt.value = n;
            opt.textContent = n;
            if (n.toLocaleLowerCase() === String(keep).toLocaleLowerCase()) opt.selected = true;
            nodes.push(opt);
          });
          meSel.replaceChildren(...nodes);
        };
        if (sched) sched.addEventListener('change', syncSched);
        if (membersEl) membersEl.addEventListener('input', syncMe);
        syncSched();
        syncMe();
      },
      preConfirm: () => {
        const v = (id) => String((document.getElementById(id) || {}).value || '');
        const contribRaw = v('ar-contrib').trim();
        const group = buildGroupFromForm({
          name: v('ar-name'),
          contribution: contribRaw ? (typeof parseFormattedNominal === 'function' ? parseFormattedNominal(contribRaw) : Number(contribRaw)) : 0,
          schedule: v('ar-schedule'),
          dayOfMonth: v('ar-day'),
          startMonth: v('ar-start'),
          datesText: v('ar-dates'),
          membersText: v('ar-members'),
          meName: v('ar-me')
        }, g);
        const gid = existingId || newGroupId(Date.now(), Math.random());
        // F4: baseHash = grup seperti yang dilihat saat form dibuka.
        const patch = { groupId: gid, group, baseHash: existingId ? groupBaseHash(g) : null };
        const fp = root.FinancePro;
        if (fp && typeof fp.normalizeArisanPatch === 'function') {
          const check = fp.normalizeArisanPatch(patch);
          if (check.errors.length) { Swal.showValidationMessage(check.errors.slice(0, 2).join(' ')); return false; }
          if (!existingId && Object.keys(groupsNow()).length >= (fp.ARISAN_MAX_GROUPS || 20)) {
            Swal.showValidationMessage(tr('arisan.too_many'));
            return false;
          }
        }
        return patch;
      }
    });
    if (!res.isConfirmed || !res.value) return;
    if (await saveGroupPatchUi(res.value)) {
      Swal.fire({ icon: 'success', title: esc(tr('arisan.saved')), timer: 1100, showConfirmButton: false, customClass: { popup: swalCls(false) } });
    }
  }

  async function deleteArisanGroup(groupId) {
    const g = groupsNow()[groupId];
    if (!g) return;
    const res = await Swal.fire({
      icon: 'warning',
      title: esc(fill('arisan.delete_title', { name: g.name })),
      text: tr('arisan.delete_text'),
      showCancelButton: true,
      confirmButtonColor: '#e11d48',
      confirmButtonText: esc(tr('btn.ya_hapus')),
      cancelButtonText: esc(tr('btn.batal')),
      customClass: { popup: swalCls(false) }
    });
    if (!res.isConfirmed) return;
    await saveGroupPatchUi({ groupId, group: null, baseHash: groupBaseHash(g) });
  }

  // Putaran: penerima + centang siapa yang sudah bayar. Disimpan hanya
  // saat tombol Simpan ditekan (satu PATCH grup).
  async function openArisanRound(groupId, roundIndex) {
    const g = groupsNow()[groupId];
    if (!g) return;
    const n = roundCount(g);
    let draft = JSON.parse(JSON.stringify(g));
    let idx = Number.isInteger(roundIndex) && roundIndex >= 1 && roundIndex <= n ? roundIndex : (currentRound(g) || n);
    const renderBody = () => {
      const box = document.getElementById('ar-round-body');
      if (!box) return;
      const recipient = roundRecipient(draft, idx);
      const paid = new Set(roundPaidIds(draft, idx));
      const recOpts = draft.members.map((m) => `<option value="${esc(m.id)}" ${recipient && recipient.id === m.id ? 'selected' : ''}>${esc(m.name)}${m.id === draft.meId ? ' (' + esc(tr('arisan.me_short')) + ')' : ''}</option>`).join('');
      const checks = draft.members.map((m) => `<label class="flex items-center gap-3 min-h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-700 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800">
          <input type="checkbox" class="ar-paid w-5 h-5 accent-teal-600 shrink-0" value="${esc(m.id)}" ${paid.has(m.id) ? 'checked' : ''}>
          <span class="text-sm font-semibold text-slate-800 dark:text-slate-100 truncate">${esc(m.name)}${m.id === draft.meId ? ' <span class="text-xs font-bold text-teal-700 dark:text-teal-300">(' + esc(tr('arisan.me_short')) + ')</span>' : ''}</span>
        </label>`).join('');
      renderHtml(box, `
        <p class="text-xs font-semibold text-slate-600 dark:text-slate-300 tabular-nums">${esc(fmtDate(roundDate(draft, idx)))} · <span class="mk-privacy-target">${esc(fill('arisan.pot', { amount: rp(draft.contribution * n) }))}</span></p>
        <div><label for="ar-recipient" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">${esc(tr('arisan.round_recipient'))}</label><select id="ar-recipient" class="swal2-input" style="margin:0.35rem 0 0;width:100%">${recOpts}</select></div>
        <div role="group" aria-labelledby="ar-paid-legend" class="space-y-2"><p id="ar-paid-legend" class="text-xs font-semibold text-slate-600 dark:text-slate-300">${esc(tr('arisan.round_paid'))}</p>${checks}</div>`);
      const recSel = document.getElementById('ar-recipient');
      if (recSel) recSel.addEventListener('change', () => {
        const rounds = draft.rounds || {};
        const r = rounds[String(idx)] || {};
        const byOrder = draft.members[idx - 1];
        if (byOrder && recSel.value === byOrder.id) delete r.recipientId; else r.recipientId = recSel.value;
        if (Object.keys(r).length) rounds[String(idx)] = r; else delete rounds[String(idx)];
        draft.rounds = rounds;
      });
      box.querySelectorAll('input.ar-paid').forEach((cb) => cb.addEventListener('change', () => {
        draft = withPaid(draft, idx, cb.value, cb.checked);
      }));
    };
    const roundOpts = Array.from({ length: n }, (_, k) => {
      const i = k + 1;
      const rec = roundRecipient(g, i);
      return `<option value="${i}" ${i === idx ? 'selected' : ''}>${esc(fill('arisan.round_of', { i, n }))} · ${esc(rec ? rec.name : '-')}</option>`;
    }).join('');
    const res = await Swal.fire({
      title: esc(g.name),
      html: `<div class="text-left space-y-3">
        <div><label for="ar-round" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">${esc(tr('arisan.round'))}</label><select id="ar-round" class="swal2-input" style="margin:0.35rem 0 0;width:100%">${roundOpts}</select></div>
        <div id="ar-round-body" class="space-y-3"></div>
      </div>`,
      showCancelButton: true,
      confirmButtonText: esc(tr('btn.simpan')),
      cancelButtonText: esc(tr('btn.batal')),
      customClass: { popup: swalCls(true) },
      didOpen: () => {
        const sel = document.getElementById('ar-round');
        if (sel) sel.addEventListener('change', () => { idx = Number(sel.value) || 1; renderBody(); });
        renderBody();
      },
      // F4: hanya delta putaran yang berubah dikirim; server
      // menggabungkannya di atas grup terkini (centang perangkat lain
      // tidak tertimpa).
      preConfirm: () => {
        const deltas = roundDeltas(g, draft);
        if (!deltas.length) return { patches: [] };
        const patch = { patches: deltas.map((round) => ({ groupId, round })) };
        const fp = root.FinancePro;
        if (fp && typeof fp.normalizeArisanPatch === 'function') {
          const check = fp.normalizeArisanPatch(patch);
          if (check.errors.length) { Swal.showValidationMessage(check.errors.slice(0, 2).join(' ')); return false; }
        }
        return patch;
      }
    });
    if (!res.isConfirmed || !res.value || !res.value.patches.length) return;
    await saveGroupPatchUi(res.value);
  }

  // Konfirmasi pencatatan transaksi arisan (pengeluaran iuranku /
  // pemasukan dapat arisan). Pilihan dompet wajib; nominal & tanggal
  // bisa diubah. Centang "tandai di putaran" ikut disimpan HANYA bila
  // pengguna membiarkannya tercentang.
  async function recordArisanTx(groupId, kind) {
    const owner = root.__mkAuthUserId;
    const g = groupsNow()[groupId];
    if (!g || !g.meId) return;
    const s = groupSummary(g, todayNow(), (DB && DB.transactions) || []);
    if (s.done) return;
    const isPayout = kind === 'payout';
    if (isPayout && !s.meIsRecipient) return;
    // F2: transaksi putaran ini sudah ada (mis. tanda setor gagal
    // tersimpan sebelumnya) — jangan catat lagi.
    const already = isPayout ? s.payoutTx : s.contributionTx;
    if (already) {
      await Swal.fire({ icon: 'info', title: esc(tr('arisan.already_recorded_title')), text: fill('arisan.already_recorded_text', { i: s.index, date: fmtDate(String(already.tanggal || '').slice(0, 10)) }), confirmButtonText: esc(tr('btn.tutup')), customClass: { popup: swalCls(false) } });
      renderArisanPanel();
      return;
    }
    const roundDay = s.date || todayNow();
    const defDate = roundDay > todayNow() ? todayNow() : roundDay;
    const defAmount = isPayout ? s.pot : g.contribution;
    const hasWallet = (DB.wallets || []).some((w) => String(w.currency || 'IDR').toUpperCase() === 'IDR');
    if (!hasWallet) {
      await Swal.fire({ icon: 'info', title: esc(tr('arisan.need_wallet')), confirmButtonText: esc(tr('btn.tutup')), customClass: { popup: swalCls(false) } });
      return;
    }
    const markLabel = isPayout ? '' : `<label class="flex items-center gap-3 min-h-11 text-sm font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"><input id="ar-tx-mark" type="checkbox" class="w-5 h-5 accent-teal-600" ${s.mePaid ? '' : 'checked'}>${esc(fill('arisan.mark_paid', { i: s.index }))}</label>`;
    const res = await Swal.fire({
      title: esc(tr(isPayout ? 'arisan.record_payout' : 'arisan.record_mine')),
      html: `<div class="text-left space-y-3">
        <p class="text-xs leading-relaxed text-slate-600 dark:text-slate-300 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70">${esc(fill(isPayout ? 'arisan.record_payout_text' : 'arisan.record_mine_text', { name: g.name, i: s.index }))}</p>
        <div><label for="ar-tx-wallet" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">${esc(tr(isPayout ? 'form.wallet_in' : 'form.wallet_out'))}</label><select id="ar-tx-wallet" class="swal2-input" style="margin:0.35rem 0 0;width:100%">${typeof walletOptions === 'function' ? walletOptions(DB.primaryBankWalletId || '', true, { idrOnly: true }) : ''}</select></div>
        <div class="grid grid-cols-2 gap-2">
          <div><label for="ar-tx-nom" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">${esc(tr('arisan.amount'))}</label><input id="ar-tx-nom" type="text" inputmode="numeric" class="swal2-input tabular-nums" style="margin:0.35rem 0 0;width:100%" value="${esc(typeof formatNominalInputValue === 'function' ? formatNominalInputValue(defAmount) : String(defAmount))}"></div>
          <div><label for="ar-tx-date" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">${esc(tr('arisan.tx_date'))}</label><input id="ar-tx-date" type="date" class="swal2-input" style="margin:0.35rem 0 0;width:100%" value="${esc(defDate)}"></div>
        </div>
        ${markLabel}
      </div>`,
      showCancelButton: true,
      confirmButtonText: esc(tr('btn.simpan')),
      cancelButtonText: esc(tr('btn.batal')),
      customClass: { popup: swalCls(true) },
      didOpen: () => { if (typeof bindNominalInputs === 'function') bindNominalInputs(['ar-tx-nom']); },
      preConfirm: () => {
        const walletId = String((document.getElementById('ar-tx-wallet') || {}).value || '');
        const raw = String((document.getElementById('ar-tx-nom') || {}).value || '');
        const nominal = Math.round(typeof parseFormattedNominal === 'function' ? parseFormattedNominal(raw) : Number(raw));
        const tanggal = String((document.getElementById('ar-tx-date') || {}).value || '').slice(0, 10);
        if (!walletId) { Swal.showValidationMessage(tr('arisan.pick_wallet')); return false; }
        if (!Number.isFinite(nominal) || nominal <= 0) { Swal.showValidationMessage(tr('arisan.amount_invalid')); return false; }
        if (!ISO_DAY.test(tanggal)) { Swal.showValidationMessage(tr('arisan.date_invalid')); return false; }
        const markEl = document.getElementById('ar-tx-mark');
        return { walletId, nominal, tanggal, mark: Boolean(markEl && markEl.checked) };
      }
    });
    if (!res.isConfirmed || !res.value) return;
    const v = res.value;
    const payload = isPayout
      ? payoutTransaction(g, s.index, v.walletId, v.tanggal, v.nominal)
      : contributionTransaction(g, s.index, v.walletId, v.tanggal, v.nominal);
    if (owner !== root.__mkAuthUserId) return;
    payload.idempotencyKey = 'arisan:' + groupId + ':' + s.index + ':' + kind;
    try {
      const savedTx = await callServer('api_addTransaction', payload);
      if (owner !== root.__mkAuthUserId) return;
      await refreshFromServer(savedTx);
      if (owner !== root.__mkAuthUserId) return;
    } catch (e) {
      if (typeof showActionError === 'function') showActionError(e);
      return;
    }
    // F2: transaksi SUDAH tercatat. Gagal menandai setor tidak boleh
    // tampil sebagai error umum (pengguna akan mencatat ulang); kartu
    // grup kini menawarkan "tandai setor" saja, bukan catat lagi.
    if (!isPayout && v.mark && !s.mePaid) {
      try {
        await saveGroupPatch({ groupId, round: { index: s.index, addPaid: [g.meId] } });
      } catch (_) {
        renderArisanPanel();
        await Swal.fire({ icon: 'warning', title: esc(tr('arisan.mark_failed_title')), text: tr('arisan.mark_failed_text'), confirmButtonText: esc(tr('btn.tutup')), customClass: { popup: swalCls(false) } });
        return;
      }
    }
    renderArisanPanel();
    Swal.fire({ icon: 'success', title: esc(tr('arisan.recorded')), timer: 1100, showConfirmButton: false, customClass: { popup: swalCls(false) } });
  }

  function arisanRecordContribution(groupId) { return recordArisanTx(groupId, 'contribution'); }
  function arisanRecordPayout(groupId) { return recordArisanTx(groupId, 'payout'); }

  // Tombol "Tandai iuranku sudah setor" (iuran sudah tercatat, tanda
  // setor belum): hanya delta putaran, tanpa transaksi apa pun.
  async function arisanMarkMePaid(groupId) {
    const g = groupsNow()[groupId];
    if (!g || !g.meId) return;
    const s = groupSummary(g, todayNow(), (DB && DB.transactions) || []);
    if (s.done || s.mePaid) return;
    await saveGroupPatchUi({ groupId, round: { index: s.index, addPaid: [g.meId] } });
  }

  const api = {
    CATEGORY,
    roundCount,
    roundDate,
    roundRecipient,
    roundPaidIds,
    currentRound,
    groupSummary,
    membersFromNames,
    pruneRounds,
    buildGroupFromForm,
    newGroupId,
    contributionTransaction,
    payoutTransaction,
    withPaid,
    findRecordedArisanTx,
    roundDeltas
  };
  root.MkArisan = api;
  Object.assign(root, {
    renderArisanPanel,
    openArisanEditor,
    openArisanRound,
    deleteArisanGroup,
    arisanRecordContribution,
    arisanRecordPayout,
    arisanMarkMePaid
  });
  if (isNode) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
