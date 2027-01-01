// @depends-on: ui-state.js
/* global DB, Swal, callServer, escapeHtmlJS, renderHtml, getSwalClass, showActionError, t, mkActionAttrs, currentLang */
/* ============================================================
   PENGINGAT OPT-IN BOT TELEGRAM (langkah 6 Catat Cepat, F2)
   Panel di Pengaturan, tepat di bawah baris Telegram.
   Bawaan MATI semua; tiap jenis dinyalakan eksplisit oleh
   pengguna dan tersimpan langsung per akun (DB.reminderSettings,
   settings server; demo = state sesi + uji kirim simulasi).
   Haul zakat mengikuti opt-in + tanggal haul panel Zakat
   langkah 5 — toggle di sini hanya memilih kanal Telegram.
   Matikan juga bisa dari bot: /pengingat + tombol inline di
   pesan pengingat. Status bot ditampilkan jujur: belum
   terhubung = pengingat tidak akan terkirim.
   ============================================================ */
(function (root) {
  'use strict';

  let botStatus = null;      // {connected, bot_username} | null=belum dicek
  let botStatusAt = 0;
  let botOwner = null;
  let botStatusPromise = null;
  let saving = false;
  let savingPrivate = false;
  let ownerEpoch = 0;

  function fillTpl(str, vars) {
    return String(str || '').replace(/\{(\w+)\}/g, (m, k) => (vars && vars[k] !== undefined ? String(vars[k]) : m));
  }
  function settings() {
    const fp = root.FinancePro;
    if (fp && typeof fp.normalizeReminderSettings === 'function') {
      return fp.normalizeReminderSettings(DB.reminderSettings).settings;
    }
    return DB.reminderSettings || {};
  }
  function zakatHaul() {
    const z = DB.zakatSettings && typeof DB.zakatSettings === 'object' ? DB.zakatSettings : {};
    return { optIn: Boolean(z.haulReminder), date: String(z.haulDate || '') };
  }
  function isDemo() {
    return Boolean(root.__mkDemoMode);
  }

  function statusOwner() {
    return isDemo() ? 'demo' : root.__mkAuthUserId || '';
  }

  function canUseBot() {
    return isDemo() || Boolean(botOwner && botOwner === statusOwner() && botStatus?.connected);
  }

  function stillHere(epoch) {
    return epoch === ownerEpoch && botOwner === statusOwner();
  }

  // A response paints the panel once. Painting never schedules a new lookup.
  function checkBotStatus(force) {
    const owner = statusOwner();
    if (owner !== botOwner) {
      botOwner = owner;
      ownerEpoch++;
      saving = savingPrivate = false;
      botStatus = null;
      botStatusPromise = null;
    }
    if (isDemo() || botStatusPromise) return;
    const ttl = botStatus && botStatus.connected ? 60000 : 10000;
    const age = Date.now() - botStatusAt;
    if (!force && botStatus && age >= 0 && age < ttl) return;

    // Cek otomatis akun yang sama boleh mempertahankan status nonaktif.
    // Status terhubung wajib diperiksa ulang sebelum kontrol diaktifkan.
    if (force || botStatus?.connected) botStatus = null;
    const request = Promise.resolve()
      .then(() => callServer('api_getTelegramBotStatus'))
      .catch(() => null)
      .then((res) => {
        if (botStatusPromise !== request) return;
        botStatusPromise = null;
        if (owner !== statusOwner()) return;
        botStatus = res && typeof res.connected === 'boolean'
          ? res : { connected: false, unavailable: true };
        botStatusAt = Date.now();
        paintReminderSettings();
      });
    botStatusPromise = request;
  }

  function refreshReminderBotStatus() {
    if (isDemo() || (botStatusPromise && botOwner === statusOwner())) return;
    checkBotStatus(true);
    paintReminderSettings();
  }

  function toggleRow(kind, field, icon, titleKey, subKey, on, disabled, extraHtml) {
    const label = on ? t('reminder.on') : t('reminder.off');
    return `<div class="px-4 sm:px-5 py-3 border-t border-slate-100 dark:border-slate-800">
      <span class="flex items-center gap-3">
        <span class="w-10 h-10 rounded-xl bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300 flex items-center justify-center shrink-0"><i class="ph ${icon} text-lg" aria-hidden="true"></i></span>
        <span class="flex-1 min-w-0">
          <span class="block text-sm font-bold text-slate-800 dark:text-white">${escapeHtmlJS(t(titleKey))}</span>
          <span class="block text-xs text-slate-500 dark:text-slate-400">${escapeHtmlJS(t(subKey))}</span>
          ${extraHtml || ''}
        </span>
        <button type="button" role="switch" ${mkActionAttrs('toggleReminder', [field])} aria-checked="${on ? 'true' : 'false'}"
          aria-label="${escapeHtmlJS(t(titleKey))}: ${escapeHtmlJS(label)}" title="${escapeHtmlJS(label)}" ${disabled ? 'disabled' : ''}
          class="mk-switch shrink-0">
          <span class="mk-switch-track" aria-hidden="true"><span class="mk-switch-knob"></span></span>
        </button>
      </span>
    </div>`;
  }

  // G7: mode privat bot Telegram. Bot boleh menyalakan; mematikan hanya
  // dari sini (keputusan pemilik). Baris tampil hanya bila bot terhubung.
  function privatePanelRow() {
    const on = DB.telegramPrivatePanel === true;
    const label = on ? t('reminder.on') : t('reminder.off');
    return `<div id="telegramPrivatePanelRow" class="px-4 sm:px-5 py-3 border-t border-slate-100 dark:border-slate-800">
      <span class="flex items-center gap-3">
        <span class="w-10 h-10 rounded-xl bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300 flex items-center justify-center shrink-0"><i class="ph ph-eye-slash text-lg" aria-hidden="true"></i></span>
        <span class="flex-1 min-w-0">
          <span class="block text-sm font-bold text-slate-800 dark:text-white">${escapeHtmlJS(t('telegram.private_mode'))}</span>
          <span class="block text-xs text-slate-500 dark:text-slate-400">${escapeHtmlJS(t('telegram.private_mode_sub'))}</span>
        </span>
        <button type="button" role="switch" ${mkActionAttrs('toggleTelegramPrivatePanel', [])} aria-checked="${on ? 'true' : 'false'}"
          aria-label="${escapeHtmlJS(t('telegram.private_mode'))}: ${escapeHtmlJS(label)}" title="${escapeHtmlJS(label)}" ${savingPrivate ? 'disabled' : ''}
          class="mk-switch shrink-0">
          <span class="mk-switch-track" aria-hidden="true"><span class="mk-switch-knob"></span></span>
        </button>
      </span>
    </div>`;
  }

  async function toggleTelegramPrivatePanel() {
    if (savingPrivate || !canUseBot()) return;
    const epoch = ownerEpoch;
    const next = DB.telegramPrivatePanel !== true;
    if (!next) {
      const answer = await Swal.fire({
        icon: 'warning',
        title: escapeHtmlJS(t('telegram.private_off_title')),
        text: t('telegram.private_off_text'),
        showCancelButton: true,
        confirmButtonText: t('telegram.private_off_confirm'),
        cancelButtonText: t('btn.batal'),
        customClass: { popup: getSwalClass() }
      });
      if (!answer || !answer.isConfirmed || !stillHere(epoch) || !canUseBot() || savingPrivate) return;
    }
    savingPrivate = true;
    paintReminderSettings();
    try {
      const saved = await callServer('api_saveTelegramPrivatePanel', next);
      if (stillHere(epoch)) {
        DB.telegramPrivatePanel = saved && typeof saved.telegramPrivatePanel === 'boolean' ? saved.telegramPrivatePanel : next;
      }
    } catch (err) {
      if (stillHere(epoch) && typeof showActionError === 'function') showActionError(err);
    } finally {
      if (stillHere(epoch)) {
        savingPrivate = false;
        paintReminderSettings();
      }
    }
  }

  function renderReminderSettings() {
    if (!document.getElementById('reminderSettingsPanel')) return;
    checkBotStatus(false);
    paintReminderSettings();
  }

  function paintReminderSettings() {
    const el = document.getElementById('reminderSettingsPanel');
    if (!el) return;
    const s = settings();
    const haul = zakatHaul();
    const demo = isDemo();
    if (botOwner !== statusOwner()) return;
    const connected = canUseBot();
    const disabledHint = escapeHtmlJS(t('reminder.disabled_hint'));
    const statusHtml = demo
      ? `<p class="text-xs font-semibold text-amber-700 dark:text-amber-300">${escapeHtmlJS(t('reminder.bot_demo'))}</p>`
      : !botStatus
        ? `<p class="text-xs text-slate-500 dark:text-slate-400">${escapeHtmlJS(t('reminder.bot_checking'))}</p>`
        : connected
          ? `<p class="text-xs font-semibold text-emerald-700 dark:text-emerald-300">${escapeHtmlJS(fillTpl(t('reminder.bot_connected'), { bot: botStatus.bot_username ? '@' + botStatus.bot_username : '' }))}</p>`
          : `<p role="status" class="text-xs font-extrabold text-amber-800 dark:text-amber-200 bg-amber-100 dark:bg-amber-500/15 border border-amber-300 dark:border-amber-700 rounded-xl px-3 py-2">${escapeHtmlJS(t(botStatus.unavailable ? 'reminder.bot_unavailable' : 'reminder.bot_not_connected'))} ${disabledHint}</p>`;
    const haulExtra = haul.optIn
      ? (haul.date
        ? `<span class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mt-0.5">${escapeHtmlJS(fillTpl(t('reminder.haul_date'), { date: haul.date }))}</span>`
        : '')
      : `<span class="block text-xs font-semibold text-amber-700 dark:text-amber-300 mt-0.5">${escapeHtmlJS(t('reminder.haul_off'))}</span>`;
    const hours = (root.FinancePro && root.FinancePro.REMINDER_HOURS_WIB) || [7, 12, 17, 19, 21];
    const hourOptions = hours.map((h) =>
      `<option value="${h}" ${Number(s.hourWib) === h ? 'selected' : ''}>${String(h).padStart(2, '0')}:00 WIB</option>`).join('');

    renderHtml(el, `
      <div class="px-4 sm:px-5 pt-3 pb-2">
        <p class="text-sm font-extrabold text-slate-800 dark:text-white">${escapeHtmlJS(t('reminder.title'))}</p>
        <p class="text-xs text-slate-500 dark:text-slate-400 mt-1">${escapeHtmlJS(t('reminder.how'))}</p>
        <div class="mt-2" aria-live="polite">${statusHtml}</div>
        ${demo ? '' : `<button type="button" ${mkActionAttrs('refreshReminderBotStatus', [])}
          class="mt-1 min-h-11 py-2 text-sm font-bold text-brand dark:text-brand-ink disabled:opacity-60"
          ${botStatusPromise ? 'disabled' : ''}>${escapeHtmlJS(t('reminder.bot_refresh'))}</button>`}
      </div>
      ${connected ? privatePanelRow() : ''}
      ${toggleRow('weekly', 'weeklySummary', 'ph-chart-bar', 'reminder.weekly', 'reminder.weekly_sub', Boolean(s.weeklySummary), !connected)}
      ${toggleRow('bill', 'billReminder', 'ph-receipt', 'reminder.bill', 'reminder.bill_sub', Boolean(s.billReminder), !connected)}
      ${toggleRow('nudge', 'gentleNudge', 'ph-pencil', 'reminder.nudge', 'reminder.nudge_sub', Boolean(s.gentleNudge), !connected)}
      ${toggleRow('haul', 'haulTelegram', 'ph-moon', 'reminder.haul', 'reminder.haul_sub', Boolean(s.haulTelegram && haul.optIn), !connected || !haul.optIn, haulExtra)}
      <div class="px-4 sm:px-5 py-3 border-t border-slate-100 dark:border-slate-800 flex items-center gap-3">
        <span class="w-10 h-10 rounded-xl bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300 flex items-center justify-center shrink-0"><i class="ph ph-calendar-blank text-lg" aria-hidden="true"></i></span>
        <span class="flex-1 min-w-0">
          <label for="reminderHourSelect" class="block text-sm font-bold text-slate-800 dark:text-white">${escapeHtmlJS(t('reminder.hour'))}</label>
          <span class="block text-xs text-slate-500 dark:text-slate-400">${escapeHtmlJS(t('reminder.hour_sub'))}</span>
        </span>
        <select id="reminderHourSelect" ${connected ? '' : 'disabled'} data-action="setReminderHour" data-args='["$value"]' data-action-on="change"
          class="min-h-11 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-bold text-slate-700 dark:text-slate-200 shrink-0">
          ${hourOptions}
        </select>
      </div>
      <div class="px-4 sm:px-5 py-3 border-t border-slate-100 dark:border-slate-800">
        <button type="button" ${mkActionAttrs('testTelegramReminder', [])} ${connected ? '' : 'disabled'}
          class="w-full min-h-11 px-4 py-2.5 rounded-2xl text-sm font-bold inline-flex items-center justify-center gap-2 ${connected
            ? 'bg-brand hover:bg-brand-hover text-white'
            : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 cursor-not-allowed'}">
          <i class="ph ph-paper-plane-tilt" aria-hidden="true"></i> ${escapeHtmlJS(t('reminder.test'))}
        </button>
        <p class="text-xs text-slate-500 dark:text-slate-400 mt-2">${escapeHtmlJS(t('reminder.test_hint'))}</p>
      </div>`);

  }

  async function saveSettings(next) {
    if (saving || !canUseBot()) return;
    const epoch = ownerEpoch;
    saving = true;
    const prev = DB.reminderSettings;
    // Bahasa pesan bot mengikuti bahasa aplikasi saat disimpan
    // (bahasa aplikasi sendiri hanya tersimpan di perangkat).
    next.lang = (typeof currentLang !== 'undefined' && currentLang === 'en') ? 'en' : 'id';
    DB.reminderSettings = next;
    renderReminderSettings();
    try {
      const saved = await callServer('api_saveReminderSettings', next);
      if (!stillHere(epoch)) return;
      if (saved && saved.reminderSettings) DB.reminderSettings = saved.reminderSettings;
      else if (saved && saved._offlineQueued) DB.reminderSettings = next;
    } catch (err) {
      if (!stillHere(epoch)) return;
      DB.reminderSettings = prev;
      if (typeof showActionError === 'function') showActionError(err);
    } finally {
      if (stillHere(epoch)) {
        saving = false;
        renderReminderSettings();
      }
    }
  }

  async function toggleReminder(field) {
    if (!canUseBot()) return;
    const s = settings();
    if (!['weeklySummary', 'billReminder', 'gentleNudge', 'haulTelegram'].includes(field)) return;
    if (field === 'haulTelegram' && !zakatHaul().optIn) return;
    const next = Object.assign({}, s, { [field]: !s[field] });
    await saveSettings(next);
  }

  async function setReminderHour(value) {
    if (!canUseBot()) return;
    const s = settings();
    await saveSettings(Object.assign({}, s, { hourWib: Number(value) }));
  }

  async function testTelegramReminder() {
    if (!canUseBot()) return;
    const epoch = ownerEpoch;
    try {
      const res = await callServer('api_testTelegramReminder');
      if (!stillHere(epoch)) return;
      botStatusAt = 0;
      await Swal.fire({
        icon: 'success',
        title: escapeHtmlJS(t('reminder.test')),
        text: res && res.simulated ? t('reminder.test_simulated') : t('reminder.test_sent'),
        customClass: { popup: getSwalClass() }
      });
    } catch (err) {
      if (stillHere(epoch) && typeof showActionError === 'function') showActionError(err);
    }
  }

  Object.assign(root, {
    renderReminderSettings,
    refreshReminderBotStatus,
    toggleReminder,
    toggleTelegramPrivatePanel,
    setReminderHour,
    testTelegramReminder
  });
})(typeof window !== 'undefined' ? window : globalThis);
