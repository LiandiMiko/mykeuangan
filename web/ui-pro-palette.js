// @depends-on: ui-state.js
/* global DB, FinancePro, FinanceAnalysis, Swal, formatShortIDR, escapeHtmlJS, escapeAttrJS, renderHtml, switchView, openForm, triggerReceiptOcr, toggleDarkMode, setLang, currentLang, filterHistoriView, t, mkActionAttrs */
/* ============================================================
   PRO FEATURES — COMMAND PALETTE & #TAGS
   ============================================================ */
(function (root) {
  'use strict';

  let cachedCmdItems = [];
  let cmdFiltered = [];
  let cmdActiveIdx = 0;
  let previousFocusEl = null;
  const t = (key) => (typeof root.t === 'function' ? root.t(key) : key);

  // G8: semua label/hint lewat kamus I18N (ID+EN) + kata kunci
  // sinonim (cmd.*_kw) yang ikut dicocokkan tapi tidak ditampilkan.
  // Fitur di modul lazy dibuka lewat mkLazy.ensureAction supaya
  // modulnya termuat dulu (pola yang sama dengan dispatcher data-action).
  function runLazyAction(name, args) {
    const call = () => (typeof root[name] === 'function' ? root[name].apply(root, args || []) : undefined);
    if (root.mkLazy && typeof root.mkLazy.ensureAction === 'function') {
      return root.mkLazy.ensureAction(name).then(call).catch((e) => console.error(name + ' (palette) err:', e));
    }
    return call();
  }

  function openViewSection(view, sectionId) {
    switchView(view);
    const scroll = () => {
      const el = document.getElementById(sectionId);
      if (el && !(el.classList && el.classList.contains('hide')) && typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    };
    const ready = root.mkLazy && typeof root.mkLazy.ensureView === 'function' ? root.mkLazy.ensureView(view) : Promise.resolve();
    ready.then(() => setTimeout(scroll, 80)).catch(() => {});
  }

  function cmd(id, label, hintKey, icon, run) {
    const kwKey = 'cmd.' + id + '_kw';
    const kw = t(kwKey);
    return { id, label, hint: t(hintKey), kw: kw === kwKey ? '' : kw, icon, run };
  }

  function buildCommandItems() {
    const items = [
      cmd('dashboard', t('nav.dashboard'), 'cmd.dashboard_hint', 'ph-squares-four', () => switchView('dashboard')),
      cmd('aset', t('nav.aset'), 'cmd.aset_hint', 'ph-piggy-bank', () => switchView('aset')),
      cmd('histori', t('nav.histori'), 'cmd.histori_hint', 'ph-list-bullets', () => switchView('histori')),
      cmd('budgeting', t('nav.budgeting'), 'cmd.budgeting_hint', 'ph-chart-pie-slice', () => switchView('budgeting')),
      cmd('laporan', t('nav.laporan'), 'cmd.laporan_hint', 'ph-file-pdf', () => switchView('laporan')),
      cmd('ai', t('nav.ai'), 'cmd.ai_hint', 'ph-sparkle', () => switchView('ai')),
      cmd('updates', t('nav.updates'), 'cmd.updates_hint', 'ph-megaphone-simple', () => switchView('updates')),
      cmd('utang', t('nav.utang'), 'cmd.utang_hint', 'ph-hand-coins', () => switchView('utang')),
      cmd('add_out', t('cmd.add_out'), 'cmd.add_out_hint', 'ph-minus-circle', () => openForm('Pengeluaran')),
      cmd('add_in', t('cmd.add_in'), 'cmd.add_in_hint', 'ph-plus-circle', () => openForm('Pemasukan')),
      cmd('transfer', t('cmd.transfer'), 'cmd.transfer_hint', 'ph-arrows-left-right', () => typeof root.openTransferModal === 'function' && root.openTransferModal('transfer')),
      cmd('scan', t('cmd.scan'), 'cmd.scan_hint', 'ph-camera', () => typeof triggerReceiptOcr === 'function' && triggerReceiptOcr()),
      cmd('zakat', t('cmd.zakat'), 'cmd.zakat_hint', 'ph-coins', () => runLazyAction('openZakatPanel')),
      cmd('amplop', t('cmd.amplop'), 'cmd.amplop_hint', 'ph-moon', () => runLazyAction('openAmplopRamadan')),
      cmd('pola', t('cmd.pola'), 'cmd.pola_hint', 'ph-arrows-clockwise', () => openViewSection('budgeting', 'billPatternSuggestions')),
      cmd('kredit', t('cmd.kredit'), 'cmd.kredit_hint', 'ph-hand-coins', () => openViewSection('utang', 'creditDebtSection')),
      cmd('arisan', t('cmd.arisan'), 'cmd.arisan_hint', 'ph-users', () => openViewSection('utang', 'arisanSection')),
      cmd('spt', t('cmd.spt'), 'cmd.spt_hint', 'ph-file-text', () => runLazyAction('openLampiranSpt')),
      cmd('kilas', t('cmd.kilas'), 'cmd.kilas_hint', 'ph-calendar-check', () => runLazyAction('openKilasBalik')),
      cmd('recap', t('cmd.recap'), 'cmd.recap_hint', 'ph-calendar-blank', () => runLazyAction('openAnnualRecapModal')),
      cmd('calc', t('cmd.calc'), 'cmd.calc_hint', 'ph-calculator', () => runLazyAction('openFinancialCalculatorsModal')),
      cmd('cadangan', t('cmd.cadangan'), 'cmd.cadangan_hint', 'ph-vault', () => runLazyAction('manageLocalRevisions')),
      cmd('rules', t('cmd.rules'), 'cmd.rules_hint', 'ph-magic-wand', () => root.openAutoCatRulesModal && root.openAutoCatRulesModal()),
      cmd('rebalance', t('cmd.rebalance'), 'cmd.rebalance_hint', 'ph-scales', () => runLazyAction('openRebalanceTargetsModal')),
      cmd('notif', t('cmd.notif'), 'cmd.notif_hint', 'ph-bell-ringing', () => root.toggleBrowserNotifications && root.toggleBrowserNotifications()),
      cmd('theme', t('cmd.theme'), 'cmd.theme_hint', 'ph-moon', () => toggleDarkMode()),
      cmd('lang', t('cmd.lang'), 'cmd.lang_hint', 'ph-translate', () => setLang(typeof currentLang !== 'undefined' && currentLang === 'id' ? 'en' : 'id'))
    ];
    if (root.sessionRole === 'admin') {
      items.push(cmd('admin', t('nav.admin'), 'cmd.admin_hint', 'ph-shield-check', () => switchView('admin')));
    }
    return items;
  }

  // Semua kata pencarian harus muncul di label, hint, atau sinonim.
  function matchCommand(item, query) {
    const words = String(query || '').trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return true;
    const hay = (item.label + ' ' + item.hint + ' ' + (item.kw || '')).toLocaleLowerCase();
    return words.every((w) => hay.includes(w));
  }

  // Gelombang 6 (U18): umumkan item aktif ke screen reader lewat
  // aria-selected pada tiap option + aria-activedescendant pada input.
  function highlightCmdItem() {
    const listEl = document.getElementById('mkCmdList');
    if (!listEl) return;
    const input = document.getElementById('mkCmdInput');
    let activeId = null;
    listEl.querySelectorAll('[data-cmd-idx]').forEach((btn, idx) => {
      const on = idx === cmdActiveIdx;
      btn.classList.toggle('bg-brand/10', on);
      btn.classList.toggle('text-brand', on);
      btn.setAttribute('aria-selected', String(on));
      if (on) {
        activeId = btn.id;
        btn.scrollIntoView({ block: 'nearest' });
      }
    });
    if (input) {
      if (activeId) input.setAttribute('aria-activedescendant', activeId);
      else if (typeof input.removeAttribute === 'function') input.removeAttribute('aria-activedescendant');
    }
  }

  function closeCommandPalette() {
    const el = document.getElementById('mkCommandPalette');
    if (el) el.remove();
    if (previousFocusEl && previousFocusEl.isConnected && typeof previousFocusEl.focus === 'function') {
      previousFocusEl.focus();
    }
    previousFocusEl = null;
  }

  function filterCommandPalette() {
    const input = document.getElementById('mkCmdInput');
    const listEl = document.getElementById('mkCmdList');
    if (!input || !listEl) return;
    cmdFiltered = cachedCmdItems.filter((it) => matchCommand(it, input.value)).slice(0, 14);
    cmdActiveIdx = 0;
    if (!cmdFiltered.length) {
      renderHtml(listEl, '<p class="p-4 text-xs text-slate-500 dark:text-slate-400 text-center">' + escapeHtmlJS(t('cmd.empty')) + '</p>');
      if (input && typeof input.removeAttribute === 'function') input.removeAttribute('aria-activedescendant');
      return;
    }
    renderHtml(listEl, cmdFiltered.map((it, idx) => `
      <button type="button" id="mkCmdOpt-${idx}" role="option" aria-selected="${idx === cmdActiveIdx ? 'true' : 'false'}" data-cmd-idx="${idx}"
              class="w-full px-3.5 py-2.5 rounded-xl text-left flex items-center justify-between gap-2 hover:bg-brand/10 hover:text-brand dark:hover:text-brand-ink transition-colors">
        <span class="min-w-0 flex items-center gap-2.5 text-xs font-bold text-slate-800 dark:text-slate-100">
          <i class="ph ${escapeHtmlJS(it.icon)} text-base text-brand dark:text-brand-ink shrink-0" aria-hidden="true"></i>
          <span class="truncate">${escapeHtmlJS(it.label)}</span>
        </span>
        <span class="shrink-0 max-w-[42%] truncate text-xs text-slate-500 dark:text-slate-400">${escapeHtmlJS(it.hint)}</span>
      </button>
    `).join(''));
    listEl.querySelectorAll('[data-cmd-idx]').forEach((btn) => {
      const idx = Number(btn.getAttribute('data-cmd-idx'));
      btn.onclick = () => {
        closeCommandPalette();
        cmdFiltered[idx].run();
      };
    });
    highlightCmdItem();
  }

  function openCommandPalette() {
    if (document.getElementById('mkCommandPalette')) {
      closeCommandPalette();
      return;
    }
    previousFocusEl = document.activeElement;
    cachedCmdItems = buildCommandItems();
    const wrap = document.createElement('div');
    wrap.id = 'mkCommandPalette';
    wrap.setAttribute('role', 'dialog');
    wrap.setAttribute('aria-modal', 'true');
    wrap.setAttribute('aria-label', t('cmd.dialog_label'));
    wrap.className = 'fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-start justify-center px-4';
    renderHtml(wrap, `
      <div class="w-full max-w-lg rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-700/80 shadow-2xl ring-1 ring-slate-900/5 dark:ring-white/10 overflow-hidden">
        <div class="p-3.5 border-b border-slate-200/80 dark:border-slate-800 flex items-center gap-2.5">
          <i class="ph ph-magnifying-glass text-lg text-brand dark:text-brand-ink shrink-0" aria-hidden="true"></i>
          <input id="mkCmdInput" type="search" enterkeyhint="go" autocomplete="off" placeholder="${escapeHtmlJS(t('cmd.placeholder'))}"
                 role="combobox" aria-expanded="true" aria-controls="mkCmdList" aria-label="${escapeHtmlJS(t('cmd.search_label'))}"
                 class="flex-1 min-w-0 bg-transparent outline-none text-sm font-medium text-slate-800 dark:text-white placeholder:text-slate-500">
          <kbd class="hidden sm:inline-block px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-500 dark:text-slate-400">ESC</kbd>
          <button id="mkCmdCloseBtn" type="button" aria-label="${escapeHtmlJS(t('cmd.close'))}" class="w-11 h-11 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0"><i class="ph ph-x text-base" aria-hidden="true"></i></button>
        </div>
        <div id="mkCmdList" role="listbox" aria-label="${escapeHtmlJS(t('cmd.list_label'))}" class="p-2 pb-3 sm:pb-2 overflow-y-auto space-y-0.5"></div>
        <div class="hidden sm:flex px-3.5 py-2 border-t border-slate-100 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/50 items-center justify-between text-xs text-slate-500 dark:text-slate-400">
          <span>${escapeHtmlJS(t('cmd.footer_nav'))}</span>
          <span>${escapeHtmlJS(t('cmd.footer_open'))}</span>
        </div>
      </div>
    `);
    wrap.onclick = (e) => { if (e.target === wrap) closeCommandPalette(); };
    wrap.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); closeCommandPalette(); return; }
      if (e.key !== 'Tab') return;
      const focusables = Array.from(wrap.querySelectorAll('input, button:not([disabled])'));
      if (!focusables.length) return;
      const idx = focusables.indexOf(document.activeElement);
      e.preventDefault();
      const nextIdx = e.shiftKey
        ? (idx <= 0 ? focusables.length - 1 : idx - 1)
        : (idx < 0 || idx >= focusables.length - 1 ? 0 : idx + 1);
      focusables[nextIdx].focus();
    });
    document.body.appendChild(wrap);
    const closeBtn = document.getElementById('mkCmdCloseBtn');
    if (closeBtn) closeBtn.onclick = closeCommandPalette;
    const input = document.getElementById('mkCmdInput');
    input.oninput = filterCommandPalette;
    input.onkeydown = (e) => {
      if (!cmdFiltered.length) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); cmdActiveIdx = (cmdActiveIdx + 1) % cmdFiltered.length; highlightCmdItem(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); cmdActiveIdx = (cmdActiveIdx - 1 + cmdFiltered.length) % cmdFiltered.length; highlightCmdItem(); }
      else if (e.key === 'Enter') { e.preventDefault(); const chosen = cmdFiltered[cmdActiveIdx]; closeCommandPalette(); if (chosen) chosen.run(); }
    };
    filterCommandPalette();
    input.focus();
  }

  function applyTagFilter(target, tag) {
    if (target === 'histori') {
      const el = document.getElementById('historiSearch');
      if (el) {
        el.value = el.value.trim() === tag ? '' : tag;
        if (typeof filterHistoriView === 'function') filterHistoriView();
      }
      return;
    }
    const lapEl = document.getElementById('lapSearch');
    if (lapEl) {
      lapEl.value = lapEl.value.trim() === tag ? '' : tag;
      lapEl.dispatchEvent(new Event('input'));
    }
  }

  function renderTagBars() {
    if (typeof FinancePro === 'undefined' || !root.isDataReady) return;
    const cycleTags = FinancePro.summarizeTags(DB.transactions || [], DB.currentPeriod, DB.payrollDay, FinanceAnalysis);
    const allTags = FinancePro.summarizeTags(DB.transactions || [], '', DB.payrollDay, FinanceAnalysis);

    const fillBar = (elId, target, items) => {
      const bar = document.getElementById(elId);
      if (!bar) return;
      if (!items.length) {
        bar.classList.add('hide');
        bar.textContent = '';
        return;
      }
      bar.classList.remove('hide');
      renderHtml(bar, '<span class="text-xs font-bold text-slate-500 dark:text-slate-400 mr-1">Tag:</span>' +
        items.slice(0, 10).map((it) => `
          <button type="button" ${mkActionAttrs('applyTagFilter', [target, it.tag])}
                  class="px-2.5 py-1 rounded-full bg-brand/10 text-brand dark:text-brand-ink text-xs font-bold hover:bg-brand/20 transition-colors">
            ${escapeHtmlJS(it.tag)} <span class="opacity-75">(${it.count} · ${escapeHtmlJS(formatShortIDR(it.expense || it.income))})</span>
          </button>
        `).join(''));
    };

    fillBar('historiTagBar', 'histori', cycleTags);
    fillBar('lapTagBar', 'laporan', allTags);
  }

  root.__mkPalette = { buildCommandItems, matchCommand };
  Object.assign(root, {
    openCommandPalette,
    closeCommandPalette,
    filterCommandPalette,
    applyTagFilter,
    renderTagBars
  });
})(typeof window !== 'undefined' ? window : globalThis);
