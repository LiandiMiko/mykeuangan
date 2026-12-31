// @depends-on: error-messages.js, finance-analysis-core.js, ui-state.js, ui-wallets.js
/* global DB, Swal, escapeHtmlJS, renderHtml, mkActionAttrs, formatRupiah, getSwalClass, t, localToday */
/* ============================================================
   JATUH TEMPO H-3 — Gelombang 4 v3.40 (dimuat malas)

   Sisi KLIEN pengingat 3 hari sebelum jatuh tempo:
   - kartu Dashboard "Jatuh tempo 3 hari lagi" (selalu, hanya baca):
     jadwal rutin pengeluaran, tagihan kartu kredit/PayLater
     (dompet dengan tanggal jatuh tempo + ada pemakaian), dan
     tanggal tempo utang yang diisi pengguna (DB.debtDueDates);
   - notifikasi lokal Android (Capacitor LocalNotifications) pukul
     08.00 pada H-3, opt-in per perangkat di Pengaturan (bawaan
     mati, izin diminta saat dinyalakan).
   Jadwal rutin yang jatuh tempo HARI INI sudah tampil di banner
   "Siap Catat" (ui-feat-recurring.js), jadi tidak diulang di kartu.
   Telegram H-3/H-1 sudah dikirim job server (reminders-bot.ts,
   sakelar "Pengingat tagihan" ui-reminders.js); modul ini tidak
   menyentuh server.

   Hitungan tanggal memakai komponen ISO + Date.UTC (sama di WIB/UTC);
   hanya jam notifikasi yang memakai jam lokal perangkat.
   ============================================================ */
(function (root) {
  'use strict';

  const WINDOW_DAYS = 3;
  const HORIZON_DAYS = 40;
  const LOCAL_NOTIF = root.MK_LOCAL_NOTIFICATIONS
    || (typeof module !== 'undefined' && module.exports ? require('./error-messages.js').MK_LOCAL_NOTIFICATIONS : null);
  if (!LOCAL_NOTIF) throw new Error('MK_LOCAL_NOTIFICATIONS (error-messages.js) belum termuat');
  const NOTIF_BASE_ID = LOCAL_NOTIF.dueSoonBaseId;
  const NOTIF_MAX = LOCAL_NOTIF.dueSoonMax;
  const NOTIF_HOUR = 8;
  const ENABLED_KEY = LOCAL_NOTIF.dueSoonEnabledKey;
  const SIG_KEY = LOCAL_NOTIF.dueSoonSigKey;

  function coreOf(opts) { return (opts && opts.core) || root.FinanceAnalysisCore || null; }
  function isIso(v) { return /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')); }
  function dayMs(v) { const [y, m, d] = String(v).slice(0, 10).split('-').map(Number); return Date.UTC(y, m - 1, d); }
  function addDays(v, n) { return new Date(dayMs(v) + n * 86400000).toISOString().slice(0, 10); }
  function daysBetween(a, b) { return Math.round((dayMs(b) - dayMs(a)) / 86400000); }
  function isActiveRule(r) { return r && String(r.active) !== 'false' && r.active !== false; }

  // Q-21 (G7): entitas utang/piutang yang sudah diarsipkan (punya
  // transaksi arsip dan tidak punya transaksi aktif) tidak punya jatuh
  // tempo lagi, walau kunci debtDueDates lama masih tersimpan.
  function archivedDebtKeys(transactions, core) {
    const archived = new Set();
    if (!Array.isArray(transactions) || !core || typeof core.parseArchivedDebtCategory !== 'function') return archived;
    const active = new Set();
    transactions.forEach((tx) => {
      const cat = String((tx && tx.kategori) || '');
      const parsed = core.parseArchivedDebtCategory(cat);
      if (parsed) { archived.add(parsed.group + '::' + parsed.name); return; }
      const m = /^(UtangApp|UtangPerson|Piutang) - (.+)$/.exec(cat);
      if (m) active.add(m[1] + '::' + m[2]);
    });
    active.forEach((key) => archived.delete(key));
    return archived;
  }

  // Semua jatuh tempo pengeluaran dalam [today, today + horizon].
  function computeDueItems(input) {
    const o = input || {};
    const core = coreOf(o);
    const today = isIso(o.today) ? o.today : '';
    if (!today) return [];
    const horizon = Math.max(0, Math.trunc(Number(o.horizonDays) || HORIZON_DAYS));
    const until = addDays(today, horizon);
    const items = [];
    (Array.isArray(o.recurring) ? o.recurring : []).forEach((r) => {
      if (!isActiveRule(r) || r.tipe !== 'Pengeluaran') return;
      if (!core || typeof core.recurringOccurrencesBetween !== 'function') return;
      core.recurringOccurrencesBetween(r, today, until).forEach((dueDate) => {
        items.push({
          key: 'rec:' + r.id + '|' + dueDate, source: 'recurring', refId: String(r.id),
          label: String(r.keterangan || '').trim() || String(r.kategori || ''),
          nominal: Number(r.nominal) || 0, dueDate, daysLeft: daysBetween(today, dueDate)
        });
      });
    });
    const balances = o.balances && typeof o.balances === 'object' ? o.balances : {};
    (Array.isArray(o.wallets) ? o.wallets : []).forEach((w) => {
      if (!w || (w.kind !== 'credit_card' && w.kind !== 'paylater')) return;
      if (!core || typeof core.computeCreditWalletSummary !== 'function') return;
      const s = core.computeCreditWalletSummary(w, Number(balances[w.id]) || 0, today);
      if (!s || !s.nextDueDate || !(s.usedAmount > 0) || s.nextDueDate > until) return;
      items.push({
        key: 'credit:' + w.id + '|' + s.nextDueDate, source: 'credit', refId: String(w.id),
        label: String(w.name || ''), currency: w.currency || 'IDR', nominal: s.usedAmount, dueDate: s.nextDueDate,
        daysLeft: daysBetween(today, s.nextDueDate)
      });
    });
    const debts = o.debtDueDates && typeof o.debtDueDates === 'object' ? o.debtDueDates : {};
    const archived = archivedDebtKeys(o.transactions, core);
    Object.keys(debts).forEach((key) => {
      const dueDate = String(debts[key] || '').slice(0, 10);
      if (!isIso(dueDate) || dueDate < today || dueDate > until) return;
      if (archived.has(key)) return;
      const name = key.includes('::') ? key.split('::').slice(1).join('::') : key;
      items.push({
        key: 'debt:' + key + '|' + dueDate, source: 'debt', refId: key,
        label: name, nominal: null, dueDate, daysLeft: daysBetween(today, dueDate)
      });
    });
    const order = { recurring: 0, credit: 1, debt: 2 };
    return items.sort((a, b) => (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1
      : order[a.source] - order[b.source] || String(a.label).localeCompare(String(b.label))));
  }

  // Kartu Dashboard: 0-3 hari lagi; rutin hari-H sudah di banner Siap Catat.
  function dueSoonForCard(items, dismissed) {
    const hide = dismissed && typeof dismissed === 'object' ? dismissed : {};
    return (Array.isArray(items) ? items : []).filter((it) => it.daysLeft >= 0 && it.daysLeft <= WINDOW_DAYS
      && !(it.source === 'recurring' && it.daysLeft === 0)
      && !Object.prototype.hasOwnProperty.call(hide, it.key));
  }

  // Notifikasi H-3: satu per jatuh tempo yang H-3-nya belum lewat.
  function h3Notifications(items, today) {
    if (!isIso(today)) return [];
    return (Array.isArray(items) ? items : [])
      .map((it) => Object.assign({}, it, { notifyDate: addDays(it.dueDate, -WINDOW_DAYS) }))
      .filter((it) => it.notifyDate >= today)
      .sort((a, b) => (a.notifyDate < b.notifyDate ? -1 : a.notifyDate > b.notifyDate ? 1
        : String(a.key).localeCompare(String(b.key))))
      .slice(0, NOTIF_MAX)
      .map((it, i) => Object.assign(it, { id: NOTIF_BASE_ID + i }));
  }

  /* ---------------- UI ---------------- */

  function storage() { return root.localStorage || null; }
  function dismissedKey() {
    const uid = root.__mkAuthUserId || (root.__mkDemoMode ? 'demo' : 'anon');
    return 'mk_due_soon_dismissed:' + encodeURIComponent(String(uid));
  }
  // { key: dueDate } — entri yang jatuh temponya sudah lewat dibuang.
  function readDismissed(today) {
    let map = {};
    try { map = JSON.parse((storage() && storage().getItem(dismissedKey())) || '{}') || {}; } catch (_) { map = {}; }
    const out = {};
    Object.keys(map).forEach((k) => { if (String(map[k]) >= today) out[k] = String(map[k]); });
    return out;
  }
  // Hari ini menurut jam perangkat (komponen lokal, bukan UTC — di WIB
  // sebelum 07.00 tanggal UTC masih kemarin).
  function todayIso() {
    if (typeof localToday === 'function') return localToday();
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function currentItems(today) {
    const db = (typeof DB !== 'undefined' && DB) || {};
    const compute = () => computeDueItems({
      recurring: db.recurring || [], wallets: db.wallets || [],
      balances: typeof root.walletBalances === 'function' ? root.walletBalances() : {},
      debtDueDates: db.debtDueDates || {}, transactions: db.transactions || [], today
    });
    return root.mkAgg ? root.mkAgg.get('dueItems|' + today, compute) : compute();
  }
  function whenText(it) {
    const date = typeof root.formatTanggalLokal === 'function' ? root.formatTanggalLokal(it.dueDate) : it.dueDate;
    const rel = it.daysLeft === 0 ? t('due.today') : it.daysLeft === 1 ? t('due.tomorrow') : t('due.in_days').replace('{n}', String(it.daysLeft));
    return rel + ' · ' + date;
  }
  const SOURCE_UI = {
    recurring: { icon: 'calendar-check', tint: 'bg-indigo-50 dark:bg-indigo-500/10 text-indigo-700 dark:text-indigo-300', labelKey: 'due.src_recurring' },
    credit: { icon: 'credit-card', tint: 'bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300', labelKey: 'due.src_credit' },
    debt: { icon: 'hand-coins', tint: 'bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-300', labelKey: 'due.src_debt' }
  };
  function itemAction(it) {
    if (it.source === 'credit') {
      return `<button type="button" ${mkActionAttrs('openTransferModal', ['pay_credit', it.refId, Number(it.nominal || 0)])} class="min-h-11 px-3 rounded-xl bg-brand/10 text-brand dark:text-brand-ink text-xs font-bold hover:bg-brand/20 transition-colors shrink-0">${escapeHtmlJS(t('due.pay'))}</button>`;
    }
    if (it.source === 'debt') {
      return `<button type="button" ${mkActionAttrs('switchView', ['utang'])} class="min-h-11 px-3 rounded-xl bg-brand/10 text-brand dark:text-brand-ink text-xs font-bold hover:bg-brand/20 transition-colors shrink-0">${escapeHtmlJS(t('due.view'))}</button>`;
    }
    return `<button type="button" ${mkActionAttrs('openBudgetingSection', ['recurringTitle'])} class="min-h-11 px-3 rounded-xl bg-brand/10 text-brand dark:text-brand-ink text-xs font-bold hover:bg-brand/20 transition-colors shrink-0">${escapeHtmlJS(t('due.view'))}</button>`;
  }

  function renderDueSoonCard() {
    const el = document.getElementById('dueSoonCard');
    if (!el) return;
    if (!root.isDataReady) { el.classList.add('hide'); renderHtml(el, ''); return; }
    const today = todayIso();
    const all = currentItems(today);
    const list = dueSoonForCard(all, readDismissed(today));
    syncDueSoonNotifications(false, all, today);
    if (!list.length) { el.classList.add('hide'); renderHtml(el, ''); return; }
    el.classList.remove('hide');
    const rows = list.map((it) => {
      const ui = SOURCE_UI[it.source] || SOURCE_UI.recurring;
      const money = it.currency && it.currency !== 'IDR'
        ? (typeof formatMoney === 'function' ? formatMoney(it.nominal, it.currency) : it.currency + ' ' + it.nominal)
        : (it.nominal ? formatRupiah(it.nominal).replace(',00', '') : '');
      const amount = money && it.source === 'credit' ? t('due.used').replace('{amount}', money) : money;
      const sub = [t(ui.labelKey), amount].filter(Boolean).join(' · ');
      return `<li class="flex items-center gap-3 py-2.5">
        <span class="w-10 h-10 rounded-xl ${ui.tint} flex items-center justify-center shrink-0"><i class="ph ph-${ui.icon} text-lg" aria-hidden="true"></i></span>
        <span class="min-w-0 flex-1">
          <span class="block text-sm font-bold text-slate-800 dark:text-white truncate" title="${escapeHtmlJS(it.label)}">${escapeHtmlJS(it.label)}</span>
          <span class="block text-xs text-slate-500 dark:text-slate-400 truncate tabular-nums">${escapeHtmlJS(sub)}</span>
          <span class="block text-xs font-bold ${it.daysLeft <= 1 ? 'text-rose-600 dark:text-rose-400' : 'text-amber-700 dark:text-amber-300'} tabular-nums">${escapeHtmlJS(whenText(it))}</span>
        </span>
        ${itemAction(it)}
        <button type="button" ${mkActionAttrs('dismissDueSoonItem', [it.key, it.dueDate])} aria-label="${escapeHtmlJS(t('due.dismiss') + ': ' + it.label)}" title="${escapeHtmlJS(t('due.dismiss'))}" class="w-11 h-11 -mr-2 rounded-full text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 flex items-center justify-center shrink-0 transition-colors"><i class="ph ph-x text-base" aria-hidden="true"></i></button>
      </li>`;
    }).join('');
    renderHtml(el, `
      <section class="rounded-2xl sm:rounded-3xl border border-amber-200/80 dark:border-amber-500/25 bg-white dark:bg-slate-900 mk-card-surface px-4 sm:px-5 pt-4 pb-2" aria-labelledby="dueSoonTitle">
        <div class="flex items-center gap-2.5">
          <span class="w-9 h-9 rounded-xl bg-amber-100 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0"><i class="ph ph-bell-ringing text-lg" aria-hidden="true"></i></span>
          <div class="min-w-0">
            <h3 id="dueSoonTitle" class="text-sm sm:text-base font-bold text-slate-800 dark:text-white leading-tight"><span class="mk-tt-lead">${escapeHtmlJS(t('due.title_lead'))}</span> <span class="mk-tt-rest">${escapeHtmlJS(t('due.title_rest'))}</span></h3>
            <p class="text-xs text-slate-500 dark:text-slate-400">${escapeHtmlJS(t('due.subtitle'))}</p>
          </div>
        </div>
        <ul class="mt-1 divide-y divide-slate-100 dark:divide-slate-800">${rows}</ul>
      </section>`);
  }

  function dismissDueSoonItem(key, dueDate) {
    const today = todayIso();
    const map = readDismissed(today);
    map[String(key)] = isIso(dueDate) ? dueDate : today;
    try { if (storage()) storage().setItem(dismissedKey(), JSON.stringify(map)); } catch (_) { /* sesi ini saja */ }
    renderDueSoonCard();
  }

  /* ---------------- Notifikasi lokal Android ---------------- */

  function notifPlugin() {
    const isNative = typeof root.isNativeApp === 'function' && root.isNativeApp();
    const p = root.Capacitor && root.Capacitor.Plugins && root.Capacitor.Plugins.LocalNotifications;
    return isNative && p ? p : null;
  }
  function notificationOwner() {
    return root.__mkDemoMode ? '' : String(root.__mkAuthUserId || '');
  }
  function isEnabled() {
    const owner = notificationOwner();
    if (!owner) return false;
    try { return Boolean(storage() && storage().getItem(ENABLED_KEY + ':' + owner) === '1'); } catch (_) { return false; }
  }
  const ALL_IDS = Array.from({ length: NOTIF_MAX }, (_, i) => ({ id: NOTIF_BASE_ID + i }));

  async function cancelAll(plugin) {
    if (plugin && typeof plugin.cancel === 'function') await plugin.cancel({ notifications: ALL_IDS });
  }

  // Jadwal ulang hanya bila daftarnya berubah (tanda tangan di
  // localStorage) — render Dashboard berulang tidak menjadwal ulang.
  function enqueueNotificationUpdate(action) {
    const pending = Promise.resolve(root.__mkDueQueue).then(action);
    root.__mkDueQueue = pending.catch(() => {});
    return pending;
  }

  function syncDueSoonNotifications(force, items, today) {
    const owner = notificationOwner();
    return enqueueNotificationUpdate(() => syncOwnerNotifications(owner, force, items, today));
  }

  async function syncOwnerNotifications(owner, force, items, today) {
    if (owner !== notificationOwner()) return { ok: false };
    const plugin = notifPlugin();
    if (!plugin || !isEnabled()) return { ok: false };
    const day = today || todayIso();
    const list = h3Notifications(items || currentItems(day), day);
    const sig = JSON.stringify(list.map((n) => [n.id, n.notifyDate, n.dueDate, t('due.notif_title')]));
    try {
      if (owner !== notificationOwner() || !isEnabled()) return { ok: false };
      if (!force && storage() && storage().getItem(SIG_KEY + ':' + owner) === sig) return { ok: true, skipped: true };
      if (typeof plugin.checkPermissions === 'function') {
        const perm = await plugin.checkPermissions();
        if (!perm || perm.display !== 'granted') return { ok: false, granted: false };
      }
      if (owner !== notificationOwner() || !isEnabled()) return { ok: false };
      await cancelAll(plugin);
      if (owner !== notificationOwner() || !isEnabled()) return { ok: false };
      const now = Date.now();
      const notifications = list.map((n) => {
        const [y, m, d] = n.notifyDate.split('-').map(Number);
        const at = new Date(y, m - 1, d, NOTIF_HOUR, 0, 0);
        const date = typeof root.formatTanggalLokal === 'function' ? root.formatTanggalLokal(n.dueDate) : n.dueDate;
        return {
          id: n.id,
          title: t('due.notif_title'),
          body: t('due.notif_due').replace('{date}', date),
          schedule: { at, allowWhileIdle: true }
        };
      }).filter((n) => n.schedule.at.getTime() > now);
      if (notifications.length && typeof plugin.schedule === 'function') await plugin.schedule({ notifications });
      if (owner !== notificationOwner() || !isEnabled()) {
        await cancelAll(plugin);
        return { ok: false };
      }
      if (storage()) storage().setItem(SIG_KEY + ':' + owner, sig);
      return { ok: true, count: notifications.length };
    } catch (_) {
      return { ok: false };
    }
  }

  function renderDueSoonSettings() {
    const el = document.getElementById('dueSoonSettingsPanel');
    if (!el) return;
    const native = Boolean(notifPlugin());
    const on = native && isEnabled();
    const stateLabel = on ? t('reminder.on') : t('reminder.off');
    renderHtml(el, `
      <div class="px-4 sm:px-5 py-3">
        <span class="flex items-center gap-3">
          <span class="w-10 h-10 rounded-xl bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0"><i class="ph ph-bell-ringing text-lg" aria-hidden="true"></i></span>
          <span class="flex-1 min-w-0">
            <span class="block text-sm font-bold text-slate-800 dark:text-white">${escapeHtmlJS(t('due.setting_title'))}</span>
            <span class="block text-xs text-slate-500 dark:text-slate-400">${escapeHtmlJS(t('due.setting_sub'))}</span>
            ${native ? '' : `<span class="block text-xs font-semibold text-amber-700 dark:text-amber-300 mt-0.5">${escapeHtmlJS(t('due.setting_android_only'))}</span>`}
          </span>
          <button type="button" role="switch" ${mkActionAttrs('toggleDueSoonReminder', [])} aria-checked="${on ? 'true' : 'false'}"
            aria-label="${escapeHtmlJS(t('due.setting_title'))}: ${escapeHtmlJS(stateLabel)}" title="${escapeHtmlJS(stateLabel)}" ${native ? '' : 'disabled'}
            class="mk-switch shrink-0">
            <span class="mk-switch-track" aria-hidden="true"><span class="mk-switch-knob"></span></span>
          </button>
        </span>
      </div>`);
  }

  async function toggleDueSoonReminder() {
    const plugin = notifPlugin();
    if (!plugin) return;
    const owner = notificationOwner();
    if (!owner) return;
    const next = !isEnabled();
    try {
      if (next) {
        let granted = true;
        if (typeof plugin.requestPermissions === 'function') {
          const perm = await plugin.requestPermissions();
          if (owner !== notificationOwner()) return;
          granted = Boolean(perm && perm.display === 'granted');
        }
        if (!granted) {
          if (typeof Swal !== 'undefined') {
            Swal.fire({ icon: 'warning', title: t('due.perm_denied'), text: t('due.perm_denied_text'), customClass: { popup: typeof getSwalClass === 'function' ? getSwalClass() : '' } });
          }
          renderDueSoonSettings();
          return;
        }
        if (storage()) { storage().setItem(ENABLED_KEY + ':' + owner, '1'); storage().removeItem(SIG_KEY + ':' + owner); }
        await syncDueSoonNotifications(true);
      } else {
        if (storage()) { storage().setItem(ENABLED_KEY + ':' + owner, '0'); storage().removeItem(SIG_KEY + ':' + owner); }
        await enqueueNotificationUpdate(() => cancelAll(plugin));
      }
    } catch (_) { /* izin/plugin gagal: status sakelar tetap jujur di bawah */ }
    renderDueSoonSettings();
  }

  const api = { WINDOW_DAYS, NOTIF_BASE_ID, NOTIF_MAX, computeDueItems, dueSoonForCard, h3Notifications };
  root.mkJatuhTempo = api;
  Object.assign(root, {
    renderDueSoonCard,
    renderDueSoonSettings,
    dismissDueSoonItem,
    toggleDueSoonReminder,
    syncDueSoonNotifications
  });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
