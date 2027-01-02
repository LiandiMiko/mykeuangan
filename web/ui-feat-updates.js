// @depends-on: error-messages.js, ui-state.js
/* global DB, FinanceAnalysis, Swal, callServer, refreshFromServer, getSwalClass, showActionError, localToday, t, escapeHtmlJS, openExternalUrl */
/* ============================================================
   FEATURES — RELEASE UPDATES & NOTIFICATION BELL CENTER
   ============================================================ */
(function (root) {
  'use strict';

  const LAST_SEEN_RELEASE_KEY = 'mk_last_seen_release';
  const DISMISSED_UPDATE_KEY = 'mk_dismissed_update_version';
  const REMOTE_VERSION_URL = 'https://liandimiko.github.io/mykeuangan/version.json';
  const DEFAULT_ANDROID_RELEASE_URL = 'https://github.com/LiandiMiko/mykeuangan/releases/latest';
  const ANDROID_RELEASE_API = 'https://api.github.com/repos/LiandiMiko/mykeuangan/releases/latest';
  const ANDROID_RELEASE_TAG_URL = 'https://github.com/LiandiMiko/mykeuangan/releases/tag/';
  let activeUpdatesTopic = 'all';
  let remoteUpdateChecked = false;
  let cachedRemoteUpdate = null;

  function getLatestReleaseMeta() {
    const viewEl = document.getElementById('view-updates');
    return {
      id: (viewEl && viewEl.getAttribute('data-latest-release')) || '',
      version: (viewEl && viewEl.getAttribute('data-latest-version')) || ''
    };
  }

  // Gelombang 1 roadmap 7 Des 2026: isi halaman Updates (~326 KB)
  // tidak lagi di-inline ke index.html. Placeholder #view-updates
  // hanya membawa meta rilis terakhir; isi penuh di-fetch dari
  // updates.html (file sendiri, ter-precache SW jadi offline tetap
  // bisa) saat view Pembaruan pertama dibuka, lalu menggantikan
  // placeholder. Gagal fetch = placeholder tetap tampil dengan
  // pesan, aplikasi lain tidak terganggu; percobaan berikutnya
  // (buka view lagi) mencoba lagi.
  let updatesLoadPromise = null;
  function ensureUpdatesLoaded() {
    const viewEl = document.getElementById('view-updates');
    if (!viewEl || !viewEl.hasAttribute('data-updates-lazy')) return Promise.resolve(true);
    if (updatesLoadPromise) return updatesLoadPromise;
    updatesLoadPromise = fetch('./updates.html')
      .then((res) => {
        if (!res.ok) throw new Error('updates.html ' + res.status);
        return res.text();
      })
      .then((html) => {
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const fresh = doc.getElementById('view-updates');
        if (!fresh) throw new Error('updates.html tidak memuat #view-updates');
        const imported = document.importNode(fresh, true);
        const current = document.getElementById('view-updates');
        if (current && current.classList.contains('hide')) imported.classList.add('hide');
        else imported.classList.remove('hide');
        if (current) current.replaceWith(imported);
        if (typeof root.applyTranslations === 'function') root.applyTranslations();
        refreshUpdatesBadge();
        filterUpdatesList();
        return true;
      })
      .catch((err) => {
        updatesLoadPromise = null;
        if (typeof console !== 'undefined' && console.warn) {
          console.warn('[updates] gagal memuat riwayat pembaruan:', err);
        }
        return false;
      });
    return updatesLoadPromise;
  }

  function hasUnreadRelease() {
    const meta = getLatestReleaseMeta();
    if (!meta.id) return false;
    try {
      return localStorage.getItem(LAST_SEEN_RELEASE_KEY) !== meta.id;
    } catch (_) {
      return false;
    }
  }

  function refreshUpdatesBadge() {
    const meta = getLatestReleaseMeta();
    const verEl = document.getElementById('navUpdatesVersion');
    if (verEl && meta.version) verEl.textContent = meta.version;
    const unread = hasUnreadRelease();
    const dotEl = document.getElementById('navUpdatesDot');
    if (dotEl) dotEl.classList.toggle('hide', !unread);
    // Titik merah juga di tab "Lainnya" (bottom nav mobile) — tombol
    // Pembaruan di sidebar disembunyikan di HP (sudah ada di sheet
    // Lainnya), jadi tanpa ini HP kehilangan penanda rilis baru.
    const moreDotEl = document.getElementById('navMoreDot');
    if (moreDotEl) moreDotEl.classList.toggle('hide', !unread);
  }

  function markLatestReleaseSeen() {
    const meta = getLatestReleaseMeta();
    if (!meta.id) return;
    try {
      localStorage.setItem(LAST_SEEN_RELEASE_KEY, meta.id);
    } catch (_) {
      /* ignore */
    }
    refreshUpdatesBadge();
    refreshNotificationBell();
  }

  function syncToggleAllReleasesButton() {
    const btn = document.getElementById('btnToggleAllReleases');
    const textEl = document.getElementById('btnToggleAllReleasesText');
    if (!btn || !textEl) return;
    const visibleDetails = Array.from(document.querySelectorAll('#updatesList [data-release-details]'))
      .filter((el) => !el.classList.contains('hide'));
    const allOpen = visibleDetails.length > 0 && visibleDetails.every((el) => el.open);
    const key = allOpen ? 'updates.collapse_all' : 'updates.expand_all';
    textEl.setAttribute('data-i18n', key);
    textEl.textContent = typeof t === 'function' ? t(key) : (allOpen ? 'Tutup Semua' : 'Buka Semua');
  }

  // Audit tampilan 27 Des 2026: tanpa cari/filter hanya 12 rilis
  // terbaru yang tampil (100 kartu = belasan layar di HP); tombol
  // #updatesShowOlderBtn menampilkan sisanya. Cari/filter topik
  // tetap menyisir SEMUA rilis.
  const RELEASE_PREVIEW_LIMIT = 12;
  let showAllReleases = false;

  function filterUpdatesList() {
    const input = document.getElementById('updatesSearchInput');
    const query = String((input && input.value) || '').trim().toLowerCase();
    const cards = Array.from(document.querySelectorAll('#updatesList [data-release-card]'));
    const autoExpand = Boolean(query) || activeUpdatesTopic !== 'all';
    const limit = !autoExpand && !showAllReleases ? RELEASE_PREVIEW_LIMIT : Infinity;
    let matchCount = 0;
    let visibleCount = 0;

    cards.forEach((card) => {
      const topics = String(card.getAttribute('data-topics') || '').split(/\s+/).filter(Boolean);
      const topicMatch = activeUpdatesTopic === 'all' || topics.includes(activeUpdatesTopic);
      const textMatch = !query || String(card.textContent || '').toLowerCase().includes(query);
      const matches = topicMatch && textMatch;
      if (matches) matchCount++;
      const visible = matches && matchCount <= limit;
      card.classList.toggle('hide', !visible);
      if (card.hasAttribute('data-release-details')) card.open = visible && autoExpand;
      if (visible) visibleCount++;
    });

    const countEl = document.getElementById('updatesCountLabel');
    if (countEl) {
      const prefix = typeof t === 'function' ? t('updates.count_showing') : 'Menampilkan';
      const unit = typeof t === 'function' ? t('updates.count_unit') : 'rilis';
      countEl.textContent = visibleCount < matchCount
        ? `${prefix} ${visibleCount} / ${matchCount} ${unit}`
        : `${prefix} ${visibleCount} ${unit}`;
    }
    const olderBtn = document.getElementById('updatesShowOlderBtn');
    if (olderBtn) {
      const hidden = matchCount - visibleCount;
      olderBtn.classList.toggle('hide', hidden <= 0);
      const textEl = document.getElementById('updatesShowOlderText');
      if (textEl && hidden > 0) {
        const tpl = typeof t === 'function' ? t('updates.show_older') : 'Tampilkan {n} rilis lama';
        textEl.textContent = String(tpl).replace('{n}', String(hidden));
      }
    }
    const emptyEl = document.getElementById('updatesEmptyState');
    if (emptyEl) emptyEl.classList.toggle('hide', visibleCount > 0);
    syncToggleAllReleasesButton();
  }

  function showOlderReleases() {
    const firstHidden = document.querySelector('#updatesList [data-release-card].hide');
    showAllReleases = true;
    filterUpdatesList();
    if (firstHidden && typeof firstHidden.focus === 'function') {
      const summary = firstHidden.querySelector('summary');
      if (summary) summary.focus({ preventScroll: false });
    }
  }

  function setUpdatesTopic(topic) {
    activeUpdatesTopic = topic || 'all';
    document.querySelectorAll('[data-updates-topic]').forEach((btn) => {
      const isActive = btn.getAttribute('data-updates-topic') === activeUpdatesTopic;
      btn.classList.toggle('bg-brand', isActive);
      btn.classList.toggle('text-white', isActive);
      btn.classList.toggle('shadow-xs', isActive);
      btn.classList.toggle('bg-slate-100', !isActive);
      btn.classList.toggle('dark:bg-slate-800', !isActive);
      btn.classList.toggle('text-slate-600', !isActive);
      btn.classList.toggle('dark:text-slate-300', !isActive);
    });
    filterUpdatesList();
  }

  function toggleAllReleaseDetails() {
    const visibleDetails = Array.from(document.querySelectorAll('#updatesList [data-release-details]'))
      .filter((el) => !el.classList.contains('hide'));
    const shouldOpen = visibleDetails.some((el) => !el.open);
    visibleDetails.forEach((el) => { el.open = shouldOpen; });
    syncToggleAllReleasesButton();
  }

  function getCurrentNotifications() {
    const feat = root.__mkFeat || {};
    const queue = typeof feat.readLocalQueue === 'function' ? feat.readLocalQueue() : [];
    const pendingItems = queue.filter((x) => !x.failed);
    const failedItems = queue.filter((x) => x.failed);
    const todayStr = localToday();
    const list = FinanceAnalysis.buildAppNotifications({
      budgets: DB.budgets,
      transactions: DB.transactions,
      recurring: DB.recurring,
      goals: DB.goals,
      offlineQueueCount: pendingItems.length
    }, DB.currentPeriod, DB.payrollDay, todayStr);

    const accountNotice = root.__mkAccountNotice;
    if (!root.__mkDemoMode && accountNotice && accountNotice.owner && accountNotice.owner === root.__mkAuthUserId) {
      list.unshift({id:'account-status',severity:'info',title:accountNotice.title,message:accountNotice.message});
    }
    if (failedItems.length > 0) {
      const sampleErr = failedItems[0].lastError ? ` (${String(failedItems[0].lastError).slice(0, 90)})` : '';
      list.unshift({
        id: 'offline:failed',
        severity: 'danger',
        title: `${failedItems.length} transaksi offline gagal sinkronisasi`,
        message: `Sinkronisasi ditolak server${sampleErr}. Coba ulang atau buang antrean bermasalah.`,
        actionType: 'offline_failed',
        actionPayload: { count: failedItems.length }
      });
    }

    if (hasUnreadRelease()) {
      const meta = getLatestReleaseMeta();
      const rawTitle = typeof t === 'function' ? t('updates.notif_title') : 'Pembaruan {version} Tersedia';
      const rawMsg = typeof t === 'function' ? t('updates.notif_msg') : 'Lihat fitur baru dan perbaikan keamanan terbaru di halaman Pembaruan.';
      list.unshift({
        id: 'release-' + meta.id,
        severity: 'info',
        title: rawTitle.replace('{version}', meta.version || ''),
        message: rawMsg,
        actionType: 'view',
        actionPayload: { view: 'updates' }
      });
    }
    return list;
  }

  function refreshNotificationBell() {
    refreshUpdatesBadge();
    const badge = document.getElementById('notifBadge');
    if (!badge || !root.isDataReady) return;
    const list = getCurrentNotifications();
    if (list.length > 0) {
      badge.textContent = list.length > 99 ? '99+' : String(list.length);
      badge.classList.remove('hide');
    } else {
      badge.textContent = '0';
      badge.classList.add('hide');
    }
  }

  async function recordRecurringFromNotif(recId) {
    const item = (DB.recurring || []).find((r) => String(r.id) === String(recId));
    if (!item) return;
    Swal.close();
    try {
      const todayStr = typeof root.recurringToday === 'function' ? root.recurringToday() : localToday();
      const due = typeof FinanceAnalysis !== 'undefined' && typeof FinanceAnalysis.getDueRecurringBills === 'function'
        ? FinanceAnalysis.getDueRecurringBills(DB.recurring || [], DB.transactions || [], todayStr, DB.currentPeriod, DB.payrollDay) : null;
      const occurrence = due?.dueBills?.find(b => String(b.id) === String(item.id))?.dueDate;
      if (!occurrence) {
        Swal.fire({ icon: 'info', title: 'Tidak ada kejadian jatuh tempo', timer: 1600, showConfirmButton: false });
        return;
      }
      const ws = (DB.wallets || []).filter((w) => String(w.currency || 'IDR').toUpperCase() === 'IDR');
      const primary = String(DB.primaryBankWalletId || '').trim();
      const targetWalletId = (primary && ws.some((w) => String(w.id) === primary))
        ? primary
        : ((ws[0] && ws[0].id) || '');
      if (!targetWalletId) {
        Swal.fire({ icon: 'warning', title: 'Belum Ada Dompet Rupiah', text: 'Jadwal rutin dicatat dalam Rupiah. Buat dompet IDR dulu; dompet valas tidak bisa menjadi tujuan pencatatan rutin.', customClass: { popup: getSwalClass() } });
        return;
      }
      const data = await callServer('api_postRecurringOccurrence', item.id, occurrence, todayStr, targetWalletId);
      let needsRefresh = data.recurringRefreshPending;
      try { await refreshFromServer(data); }
      catch (_) { needsRefresh = true; }
      const notice = data.created ? 'Jadwal rutin dicatat!'
        : data.recurringPostStatus === 'already_recorded' ? 'Jadwal ini sudah dicatat.'
        : (data.recurringPostMessage || 'Jadwal tidak dicatat.');
      Swal.fire({ icon: data.created ? 'success' : 'info', title: notice,
        text: needsRefresh ? 'Muat ulang untuk memperbarui tampilan.' : '', timer: 1600,
        showConfirmButton: false, customClass: { popup: getSwalClass() } });
    } catch (err) {
      if (typeof showActionError === 'function') showActionError(err);
    }
  }

  // Gelombang 5.3 (Q10): delegasi ke escapeHtmlJS — yang sendiri
  // mendelegasikan ke escapeHtml() kanonis (error-messages.js).
  // Rantai replace lama dihapus; jangan salin lagi ke sini.
  function escUpdateHtml(value) {
    if (typeof escapeHtmlJS === 'function') return escapeHtmlJS(value);
    return escapeHtml(value);
  }

  function safeHttpsUrl(url, fallback) {
    const clean = String(url || '').trim();
    return /^https:\/\//i.test(clean) ? clean : fallback;
  }

  function parseSemverParts(raw) {
    const m = String(raw || '').trim().match(/^v?(\d+)\.(\d+)(?:\.(\d+))?(?:[-+].*)?$/i);
    return m ? [Number(m[1]), Number(m[2]), Number(m[3] || 0)] : null;
  }

  function compareSemver(a, b) {
    const pa = parseSemverParts(a);
    const pb = parseSemverParts(b);
    if (!pa || !pb) return 0;
    for (let i = 0; i < 3; i++) {
      if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
    }
    return 0;
  }

  function getInstalledAppVersion() {
    if (typeof document !== 'undefined') {
      const metaEl = document.querySelector('meta[name="app-version"]');
      const rawMeta = metaEl && metaEl.getAttribute('content');
      if (parseSemverParts(rawMeta)) return String(rawMeta).trim();
    }
    const parsed = parseSemverParts(getLatestReleaseMeta().version);
    return parsed ? parsed.join('.') : '0.0.0';
  }

  function evaluateRemoteVersion(currentVersion, manifest) {
    const m = manifest && typeof manifest === 'object' ? manifest : {};
    const curNorm = (parseSemverParts(currentVersion) || [0, 0, 0]).join('.');
    const latestParsed = parseSemverParts(m.version);
    const latestNorm = latestParsed ? latestParsed.join('.') : '';
    const minParsed = parseSemverParts(m.minSupportedVersion);
    const minNorm = minParsed ? minParsed.join('.') : '';
    const hasUpdate = Boolean(latestNorm) && compareSemver(curNorm, latestNorm) < 0;
    const forceUpdate = hasUpdate && Boolean(minNorm) && compareSemver(curNorm, minNorm) < 0;
    const notes = Array.isArray(m.notes) ? m.notes.map((n) => String(n || '').trim()).filter(Boolean).slice(0, 4) : [];
    return {
      hasUpdate,
      forceUpdate,
      currentVersion: curNorm,
      latestVersion: latestNorm || curNorm,
      minSupportedVersion: minNorm,
      releaseTitle: String(m.releaseTitle || '').trim(),
      notes,
      androidUrl: safeHttpsUrl(m.androidUrl, DEFAULT_ANDROID_RELEASE_URL),
      webUrl: safeHttpsUrl(m.webUrl, REMOTE_VERSION_URL.replace(/\/version\.json$/, '/'))
    };
  }

  function evaluatePublishedAndroidRelease(currentVersion, release, manifest) {
    const tag = release && typeof release.tag_name === 'string' ? release.tag_name : '';
    const validTag = /^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(tag);
    const expectedSignedName = 'MyKeuGuech-' + tag + '-release.apk';
    const expectedDebugName = 'MyKeuGuech-' + tag + '-debug.apk';
    const assets = release && Array.isArray(release.assets) ? release.assets : [];
    const apks = assets.filter((asset) => asset && typeof asset.name === 'string' && /\.apk$/i.test(asset.name));
    // Signed APK stays the first choice; the debug APK published on the same
    // Releases page is accepted as a fallback (debug route, 6 Des 2026 — the
    // app itself is installed from that same debug APK). Only the two exact
    // expected names for this tag are ever chosen; any other .apk is ignored.
    const chosen = apks.find((asset) => asset.name === expectedSignedName)
      || apks.find((asset) => asset.name === expectedDebugName);
    const ready = validTag && !release.draft && !release.prerelease && Boolean(chosen)
      && chosen.state === 'uploaded' && Number(chosen.size) > 0;
    // Pages can publish before Android device QA and must not drive an Android
    // update dialog by itself. The public pipeline independently validates
    // APK signing continuity. Normally this stays a soft update.
    // Pengecualian rotasi kunci K1 (15 Des 2026): bila manifest
    // version.json menyatakan minSupportedVersion di atas versi
    // terpasang (mis. 3.23.0 sesudah kunci legacy dimatikan) DAN APK
    // pengganti benar-benar sudah terbit, update menjadi WAJIB —
    // APK lama memang tidak akan bisa terhubung lagi, jadi berhenti
    // dengan pesan jelas lebih jujur daripada error login misterius.
    // Tanpa APK terbit, tidak ada paksaan (pengguna tidak dikunci
    // tanpa jalan keluar).
    const m = manifest && typeof manifest === 'object' ? manifest : {};
    const status = evaluateRemoteVersion(currentVersion, ready ? {
      version: tag,
      releaseTitle: release.name,
      minSupportedVersion: m.minSupportedVersion,
      notes: m.notes,
      androidUrl: ANDROID_RELEASE_TAG_URL + tag,
    } : {});
    return Object.assign(status, { androidPackageAvailable: ready, androidPackageName: chosen ? chosen.name : '' });
  }

  function trUpdate(key, fallback, vars) {
    const base = typeof t === 'function' ? t(key) : '';
    let out = base && base !== key ? base : fallback;
    if (vars && typeof vars === 'object') {
      Object.keys(vars).forEach((k) => { out = out.replaceAll(`{${k}}`, String(vars[k] == null ? '' : vars[k])); });
    }
    return out;
  }

  function fireUpdateNotice(icon, titleText, textKey, fallback, vars) {
    if (typeof Swal === 'undefined') return null;
    return Swal.fire({
      icon,
      title: titleText,
      text: trUpdate(textKey, fallback, vars),
      customClass: { popup: typeof getSwalClass === 'function' ? getSwalClass() : '' }
    });
  }

  function renderRemoteUpdateBanner(status) {
    if (typeof document === 'undefined') return;
    const banner = document.getElementById('remoteUpdateBanner');
    if (!banner) return;
    if (!status || !status.hasUpdate) { banner.classList.add('hide'); return; }
    const titleEl = document.getElementById('remoteUpdateBannerTitle');
    const metaEl = document.getElementById('remoteUpdateBannerMeta');
    if (titleEl) titleEl.textContent = trUpdate('updates.available_title', 'Update v{latest} Tersedia', { latest: status.latestVersion });
    if (metaEl) metaEl.textContent = status.releaseTitle || trUpdate('updates.banner_desc', 'Versi baru aplikasi sudah tersedia. Segera perbarui agar fitur & keamanan tetap mutakhir.');
    banner.classList.remove('hide');
  }

  async function applyUpdateAction(status) {
    const isNative = typeof root.isNativeApp === 'function' && root.isNativeApp();
    if (isNative) {
      if (typeof openExternalUrl === 'function') await openExternalUrl(status.androidUrl);
      else if (typeof root.open === 'function') root.open(status.androidUrl, '_blank', 'noopener,noreferrer');
      return;
    }
    try {
      if (root.navigator && 'serviceWorker' in root.navigator) {
        const sw = root.navigator.serviceWorker;
        const reg = await sw.getRegistration();
        if (reg && reg.waiting) {
          let waitCtrl = null;
          let cleanup = null;
          if (typeof sw.addEventListener === 'function') {
            let timerId = null;
            let onCtrl = null;
            waitCtrl = new Promise((resolve) => {
              let settled = false;
              const done = () => {
                if (settled) return;
                settled = true;
                if (timerId !== null) clearTimeout(timerId);
                if (onCtrl && typeof sw.removeEventListener === 'function') {
                  try { sw.removeEventListener('controllerchange', onCtrl); } catch (_) { /* ignore */ }
                }
                resolve();
              };
              onCtrl = done;
              sw.addEventListener('controllerchange', onCtrl, { once: true });
              timerId = setTimeout(done, 1500);
            });
            cleanup = () => {
              if (timerId !== null) clearTimeout(timerId);
              if (onCtrl && typeof sw.removeEventListener === 'function') {
                try { sw.removeEventListener('controllerchange', onCtrl); } catch (_) { /* ignore */ }
              }
            };
          }
          reg.waiting.postMessage({ type: 'SKIP_WAITING' });
          if (waitCtrl) {
            try { await waitCtrl; } finally { if (cleanup) cleanup(); }
          }
        } else if (reg && typeof reg.update === 'function') {
          await reg.update();
        }
      }
    } catch (_) { /* ignore SW fallback */ }
    if (root.location && typeof root.location.reload === 'function') root.location.reload();
  }

  async function showAppUpdatePopup(status) {
    if (!status || !status.hasUpdate || typeof Swal === 'undefined') return null;
    const isNative = typeof root.isNativeApp === 'function' && root.isNativeApp();
    const title = status.forceUpdate
      ? trUpdate('updates.required_title', 'Wajib Update ke v{latest}', { latest: status.latestVersion })
      : trUpdate('updates.available_title', 'Update v{latest} Tersedia', { latest: status.latestVersion });
    const iconCls = status.forceUpdate ? 'ph-bold ph-warning-circle text-rose-600 dark:text-rose-400' : 'ph-bold ph-rocket-launch text-brand dark:text-brand-ink';
    const iconBg = status.forceUpdate ? 'bg-rose-100 dark:bg-rose-500/20' : 'bg-brand/10';
    const notesHtml = status.notes.length
      ? `<ul class="mt-3 space-y-1.5 text-left text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/70 rounded-2xl p-3 border border-slate-200/70 dark:border-slate-700/70">${status.notes.map((item) => `<li class="flex items-start gap-2"><i class="ph-bold ph-check-circle text-brand dark:text-brand-ink mt-0.5 shrink-0" aria-hidden="true"></i><span>${escUpdateHtml(item)}</span></li>`).join('')}</ul>`
      : '';
    const hintText = status.forceUpdate
      ? trUpdate('updates.required_reason', 'Versi lama tidak lagi bisa terhubung ke server demi keamanan. Perbarui untuk lanjut memakai MyKeuGuech — data Anda aman di server.')
      : isNative
        ? trUpdate('updates.android_hint', 'Anda akan diarahkan ke halaman unduhan APK terbaru. Pasang tanpa menghapus versi lama agar pengaturan lokal tetap aman.')
        : trUpdate('updates.web_hint', 'Versi web terbaru akan dimuat ulang agar seluruh fitur mutakhir langsung aktif.');
    const bodyHtml = `<div class="text-center space-y-2.5"><div class="w-12 h-12 rounded-2xl ${iconBg} mx-auto flex items-center justify-center"><i class="${iconCls} text-2xl" aria-hidden="true"></i></div><div class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-100 dark:bg-slate-800 text-xs font-bold text-slate-600 dark:text-slate-300 tabular-nums"><span>v${escUpdateHtml(status.currentVersion)}</span><i class="ph ph-arrow-right text-xs" aria-hidden="true"></i><span class="text-brand dark:text-brand-ink">v${escUpdateHtml(status.latestVersion)}</span></div>${status.releaseTitle ? `<p class="text-xs font-bold text-slate-800 dark:text-slate-100 leading-snug">${escUpdateHtml(status.releaseTitle)}</p>` : ''}${notesHtml}<p class="text-xs text-slate-500 dark:text-slate-400 leading-relaxed pt-1">${escUpdateHtml(hintText)}</p></div>`;

    root.__mkForceUpdateActive = Boolean(status.forceUpdate);
    const swalOpts = {
      title,
      html: bodyHtml,
      showConfirmButton: true,
      confirmButtonText: trUpdate('updates.update_now', 'Update Sekarang'),
      showCancelButton: !status.forceUpdate,
      cancelButtonText: trUpdate('updates.later', 'Nanti Saja'),
      allowOutsideClick: !status.forceUpdate,
      allowEscapeKey: !status.forceUpdate,
      customClass: { popup: typeof getSwalClass === 'function' ? getSwalClass() : '' },
      didClose: () => { root.__mkForceUpdateActive = false; }
    };
    if (status.forceUpdate) swalOpts.preConfirm = () => { applyUpdateAction(status); return false; };

    const res = await Swal.fire(swalOpts);
    if (!status.forceUpdate && res && res.isConfirmed) await applyUpdateAction(status);
    else if (!status.forceUpdate && res && res.dismiss) {
      try { localStorage.setItem(DISMISSED_UPDATE_KEY, status.latestVersion); } catch (_) { /* ignore */ }
    }
    return res;
  }

  function resolveVersionManifestUrl() {
    const cfgUrl = root.APP_CONFIG && root.APP_CONFIG.VERSION_MANIFEST_URL;
    if (cfgUrl && /^https:\/\//i.test(String(cfgUrl).trim())) return String(cfgUrl).trim();
    if (typeof root.isNativeApp === 'function' && root.isNativeApp()) return REMOTE_VERSION_URL;
    const proto = root.location && root.location.protocol;
    return proto === 'http:' || proto === 'https:' ? './version.json' : REMOTE_VERSION_URL;
  }

  function setCheckUpdateLoading(loading) {
    if (typeof document === 'undefined') return;
    const btn = document.getElementById('btnCheckAppUpdate');
    const txt = document.getElementById('btnCheckAppUpdateText');
    if (btn) { btn.disabled = loading; btn.setAttribute('aria-busy', loading ? 'true' : 'false'); }
    if (txt) {
      const key = loading ? 'updates.checking' : 'updates.check_now';
      txt.setAttribute('data-i18n', key);
      txt.textContent = trUpdate(key, loading ? 'Memeriksa...' : 'Cek Pembaruan');
    }
  }

  async function checkRemoteAppUpdate(opts = {}) {
    const manual = Boolean(opts && opts.manual);
    if (!manual) {
      const mainEl = typeof document !== 'undefined' && document.getElementById('mainContent');
      const blocked = typeof Swal !== 'undefined' && typeof Swal.isVisible === 'function' && Swal.isVisible();
      if (remoteUpdateChecked || (root.navigator && root.navigator.onLine === false) || blocked || (mainEl && mainEl.classList.contains('blur-md'))) {
        return cachedRemoteUpdate;
      }
    } else if (root.navigator && root.navigator.onLine === false) {
      await fireUpdateNotice('info', trUpdate('updates.check_now', 'Cek Pembaruan'), 'updates.offline_msg', 'Perangkat sedang offline. Hubungkan ke internet untuk memeriksa pembaruan.');
      return null;
    }

    if (manual) setCheckUpdateLoading(true);
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 5000) : null;
    try {
      const isNative = typeof root.isNativeApp === 'function' && root.isNativeApp();
      const fetchOpts = {
        cache: isNative ? 'no-cache' : 'no-store',
        signal: controller ? controller.signal : undefined
      };
      const resp = await root.fetch(isNative ? ANDROID_RELEASE_API : `${resolveVersionManifestUrl()}?t=${Date.now()}`, fetchOpts);
      if (!resp.ok && !(isNative && resp.status === 404)) throw new Error(`HTTP ${resp.status}`);
      const metadata = resp.ok ? await resp.json() : null;
      // Native: manifest version.json hanya untuk minSupportedVersion
      // (gerbang wajib-update K1). Gagal mengambilnya = update lunak
      // seperti biasa, bukan error.
      let manifest = null;
      if (isNative) {
        try {
          const mResp = await root.fetch(`${REMOTE_VERSION_URL}?t=${Date.now()}`, fetchOpts);
          if (mResp.ok) manifest = await mResp.json();
        } catch (_) { /* lunak saja */ }
      }
      const status = isNative
        ? evaluatePublishedAndroidRelease(getInstalledAppVersion(), metadata, manifest)
        : evaluateRemoteVersion(getInstalledAppVersion(), metadata);
      cachedRemoteUpdate = status;
      remoteUpdateChecked = true;
      renderRemoteUpdateBanner(status);

      if (status.hasUpdate) {
        let dismissed = '';
        try { dismissed = localStorage.getItem(DISMISSED_UPDATE_KEY) || ''; } catch (_) { /* ignore */ }
        if (manual || status.forceUpdate || dismissed !== status.latestVersion) await showAppUpdatePopup(status);
      } else if (manual && isNative && !status.androidPackageAvailable) {
        await fireUpdateNotice('info', trUpdate('updates.check_now', 'Cek Pembaruan'),
          'updates.android_no_signed_release', 'Belum ada paket pembaruan Android yang bisa diunduh.');
      } else if (manual) {
        await fireUpdateNotice('success', trUpdate('updates.up_to_date_title', 'Aplikasi Sudah Terbaru'), 'updates.up_to_date_msg', 'Anda sudah memakai versi terbaru (v{current}).', { current: status.currentVersion });
      }
      return status;
    } catch (_) {
      if (manual) await fireUpdateNotice('warning', trUpdate('updates.check_now', 'Cek Pembaruan'), 'updates.error_msg', 'Gagal memeriksa pembaruan sekarang. Silakan coba lagi beberapa saat lagi.');
      return null;
    } finally {
      if (timer) clearTimeout(timer);
      if (manual) setCheckUpdateLoading(false);
    }
  }


  // === What's New bisa diklik (perintah Liandi 11 Des 2026) ===
  // ATURAN RILIS KE DEPAN (wajib): setiap poin kartu rilis yang
  // menyebut fitur/tampilan yang punya lokasi nyata di aplikasi
  // WAJIB diberi tombol "Lihat" ber-target dari registry ini
  // (data-action="openReleaseTarget" data-args='["<kunci>"]' di
  // src/updates.html). Perbaikan tak terlihat (server/CI/drift)
  // JANGAN dikarang targetnya — biarkan teks biasa. Target baru =
  // tambah entri registry + tes tests/whatsnew-klik-target.test.js
  // membuktikan view dikenal & elemen tujuan ada di src/*.html.
  const RELEASE_FEATURE_TARGETS = {
    'zakat': { view: 'budgeting', anchor: 'zakatSection', label: 'Zakat di Budgeting' },
    'langganan': { view: 'budgeting', anchor: 'subscriptionPanel', fallbackAnchor: 'recurringSection', label: 'Pelacak langganan di Budgeting' },
    'jadwal-rutin': { view: 'budgeting', anchor: 'recurringSection', label: 'Tagihan & Transaksi Rutin di Budgeting' },
    'evaluasi-bulanan': { view: 'budgeting', anchor: 'cashReview', openDetails: 'cashReview', label: 'Evaluasi bulanan di Budgeting' },
    'belanja-mingguan': { view: 'budgeting', anchor: 'budgetList', label: 'Belanja mingguan' },
    'simulasi-belanja': { view: 'budgeting', anchor: 'budgetList', label: 'Simulasi belanja per kategori' },
    'budgeting': { view: 'budgeting', label: 'Budgeting' },
    'template': { view: 'dashboard', anchor: 'quickTemplateChips', label: 'Template 1-ketuk di Dashboard' },
    'dashboard': { view: 'dashboard', label: 'Dashboard' },
    'catat': { view: 'form-transaction', label: 'Catat transaksi' },
    'split': { view: 'form-transaction', anchor: 'splitBillBox', openDetails: 'tr_advanced_details', label: 'Split Bill di form Catat' },
    'histori': { view: 'histori', label: 'Histori' },
    'aset': { view: 'aset', label: 'Aset & Dompet' },
    'laporan': { view: 'laporan', label: 'Laporan' },
    'kilas-balik': { view: 'laporan', anchor: 'lapKilasBalikBtn', label: 'Kilas Balik di Laporan' },
    'lampiran-spt': { view: 'aset', anchor: 'asetSptBtn', label: 'Lampiran SPT di Aset' },
    'amplop-ramadan': { view: 'budgeting', anchor: 'budgetAmplopBtn', openDetails: 'budgetTools', label: 'Amplop Ramadan di Budgeting' },
    'streak-hemat': { view: 'dashboard', anchor: 'dashKalenderCard', label: 'Kalender & streak hemat di Dashboard' },
    'target-emas': { view: 'budgeting', anchor: 'financialGoalsTitle', label: 'Target Keuangan di Budgeting' },
    'utang-piutang': { view: 'utang', label: 'Utang & Piutang' },
    'workspace': { view: 'settings', anchor: 'settingsWorkspaceBtn', label: 'Workspace Bersama di Pengaturan' },
    'telegram-pengingat': { view: 'settings', anchor: 'reminderSettingsPanel', label: 'Pengingat Telegram di Pengaturan' },
    // demoAnchor: di Mode Demo Pengaturan terkunci, tapi kontrol
    // backsound demo hidup di banner demo (#demoPixelBgmMuteBtn,
    // web/ui-shell.js) — sorot itu, jangan kena gerbang daftar.
    // fallbackAnchor: tema non-Pixel menyembunyikan kontrolnya
    // (.mk-pixel-bgm-only), jadi jatuh ke pemilih tema + petunjuk.
    'pixel-backsound': { view: 'settings', anchor: 'pixelBgmMuteBtn', fallbackAnchor: 'settingsThemeRow', demoAnchor: 'demoPixelBgmMuteBtn', label: 'Backsound Pixel di Pengaturan' },
    'impor-csv': { view: 'laporan', anchor: 'lapImportBtn', openDetails: 'lapImportMenu', label: 'Impor CSV di Laporan' },
    'screen-privacy': { view: 'settings', anchor: 'settingsScreenPrivacyRow', label: 'Blokir Screenshot di Pengaturan' },
    'tema': { view: 'settings', anchor: 'settingsThemeRow', label: 'Pilih tema di Pengaturan' },
    'pengaturan': { view: 'settings', label: 'Pengaturan' }
  };
  const DEMO_ALLOWED_RELEASE_VIEWS = new Set(['dashboard', 'form-transaction', 'laporan', 'histori', 'budgeting', 'updates']);
  let releaseHighlightTimer = null;
  let releaseNoticeTimer = null;

  const releaseAnchorVisible = (el) => Boolean(el) && !el.classList.contains('hide')
    && typeof el.getClientRects === 'function' && el.getClientRects().length > 0;

  // Petunjuk jujur non-modal (di bawah lapisan dialog/PIN, tidak
  // menembus prompt apa pun) untuk klik yang tidak bisa langsung
  // mendarat di fitur: PIN terkunci, backsound di tema non-Pixel.
  function showReleaseNotice(idText, enText) {
    if (typeof document === 'undefined' || !document.body) return;
    let en = false;
    try { en = localStorage.getItem('lang') === 'en'; } catch (_) { /* abaikan */ }
    let notice = document.getElementById('mkReleaseNotice');
    if (!notice) {
      notice = document.createElement('div');
      notice.id = 'mkReleaseNotice';
      notice.setAttribute('role', 'status');
      notice.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);'
        + 'bottom:calc(5.5rem + var(--safe-area-inset-bottom,env(safe-area-inset-bottom,0px)));'
        + 'z-index:40;max-width:min(92vw,26rem);background:rgba(15,23,42,0.94);color:#f8fafc;'
        + 'padding:10px 16px;border-radius:1rem;font-size:12px;font-weight:700;'
        + 'box-shadow:0 10px 30px rgba(0,0,0,0.3);pointer-events:none;text-align:center;';
      document.body.appendChild(notice);
    }
    notice.textContent = en ? enText : idText;
    if (releaseNoticeTimer) clearTimeout(releaseNoticeTimer);
    releaseNoticeTimer = setTimeout(() => notice.remove(), 4200);
  }

  function highlightReleaseAnchor(anchor, opts) {
    const reduced = typeof root.matchMedia === 'function'
      && root.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Tunggu satu frame: render malas panel tujuan + animasi masuk
    // view selesai dulu supaya posisi scroll akurat.
    const reveal = () => {
      document.querySelectorAll('.mk-release-highlight').forEach((el) => el.classList.remove('mk-release-highlight'));
      anchor.classList.add('mk-release-highlight');
      try {
        // Banner demo sticky: scrollIntoView menganggapnya sudah
        // terlihat dan tidak menggerakkan halaman, sorotan jadi di
        // luar frame. Tujuan banner = gulir ke atas halaman.
        if (opts && opts.toTop && typeof root.scrollTo === 'function') {
          root.scrollTo({ top: 0, behavior: 'auto' }); // instan: gulir halus dari kartu lama makan masa sorotan
        } else {
          anchor.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
        }
      } catch (_) { /* abaikan */ }
      if (releaseHighlightTimer) clearTimeout(releaseHighlightTimer);
      releaseHighlightTimer = setTimeout(() => anchor.classList.remove('mk-release-highlight'), 2600);
      if (!anchor.hasAttribute('tabindex')) anchor.setAttribute('tabindex', '-1');
      try { anchor.focus({ preventScroll: true }); } catch (_) { /* abaikan */ }
    };
    if (typeof root.requestAnimationFrame === 'function') root.requestAnimationFrame(() => setTimeout(reveal, 60));
    else setTimeout(reveal, 60);
  }

  function openReleaseTarget(key) {
    const target = RELEASE_FEATURE_TARGETS[String(key || '')];
    if (!target || typeof root.switchView !== 'function') return false;
    // Terkunci PIN (cek flag sesi mk_pin_unlocked — bukan bukti
    // prompt sedang tampil, lihat docs/WHATSNEW-KLIK.md): jangan
    // navigasi di balik layar kunci; beri umpan balik jujur yang
    // tidak menembus/menutup prompt PIN/biometrik.
    try {
      if (localStorage.getItem('mk_app_pin_hash') && sessionStorage.getItem('mk_pin_unlocked') !== '1') {
        showReleaseNotice('Buka kunci PIN dulu, lalu ketuk lagi tombol Lihat ini.',
          'Unlock with your PIN first, then tap this See it button again.');
        return false;
      }
    } catch (_) { /* storage tak tersedia: lanjut, switchView tetap pagar */ }
    // Mode Demo + target ber-demoAnchor (backsound Pixel): kontrol
    // aslinya ada di banner demo, jadi sorot itu tanpa pindah view
    // dan tanpa gerbang daftar. Di tema non-Pixel kontrol banner
    // tersembunyi (.mk-pixel-bgm-only) — beri petunjuk jujur.
    if (root.__mkDemoMode && target.demoAnchor) {
      const demoAnchor = document.getElementById(target.demoAnchor);
      if (releaseAnchorVisible(demoAnchor)) {
        highlightReleaseAnchor(demoAnchor, { toTop: true });
        return true;
      }
      showReleaseNotice('Backsound hanya ada di tema Pixel — ganti tema ke Pixel dulu, kontrolnya muncul di banner demo.',
        'Backsound lives in the Pixel theme only — switch to the Pixel theme first and its controls appear in the demo banner.');
      return false;
    }
    // Mode Demo: view terkunci ditangani jujur oleh gerbang demo
    // switchView (dialog daftar gratis), bukan layar blank/macet.
    if (root.__mkDemoMode && !DEMO_ALLOWED_RELEASE_VIEWS.has(target.view)) {
      root.switchView(target.view);
      return false;
    }
    root.switchView(target.view);
    const viewEl = document.getElementById('view-' + target.view);
    if (!viewEl || viewEl.classList.contains('hide')) return false;
    if (target.openDetails) {
      const det = document.getElementById(target.openDetails);
      if (det && 'open' in det) det.open = true;
    }
    // Panel tujuan bisa tersembunyi saat kosong (mis. langganan
    // belum ada) atau karena tema (kontrol Pixel di tema lain):
    // jatuh ke bagian relevan (fallbackAnchor), jangan sorot
    // elemen hide / judul view yang tak menjelaskan apa-apa.
    // Budgeting bertab (27 Des 2026): buka panel pemilik anchor dulu,
    // kalau tidak anchor di panel tersembunyi dianggap tak terlihat.
    const revealPanel = (el) => {
      if (el && typeof root.revealBudgetPanelFor === 'function') root.revealBudgetPanelFor(el);
      return el;
    };
    let anchor = target.anchor ? revealPanel(document.getElementById(target.anchor)) : null;
    let usedFallback = false;
    if (!releaseAnchorVisible(anchor) && target.fallbackAnchor) {
      anchor = revealPanel(document.getElementById(target.fallbackAnchor));
      usedFallback = releaseAnchorVisible(anchor);
    }
    if (!releaseAnchorVisible(anchor)) anchor = viewEl.querySelector('h2') || viewEl;
    highlightReleaseAnchor(anchor);
    if (usedFallback && String(key) === 'pixel-backsound') {
      showReleaseNotice('Backsound hanya ada di tema Pixel — pilih tema Pixel di sini, kontrolnya muncul di bawah.',
        'Backsound lives in the Pixel theme only — pick the Pixel theme here and its controls appear below.');
    }
    return true;
  }

  Object.assign(root, {
    openReleaseTarget,
    __mkReleaseTargets: RELEASE_FEATURE_TARGETS,
    refreshUpdatesBadge,
    ensureUpdatesLoaded,
    markLatestReleaseSeen,
    setUpdatesTopic,
    filterUpdatesList,
    showOlderReleases,
    toggleAllReleaseDetails,
    getCurrentNotifications,
    refreshNotificationBell,
    recordRecurringFromNotif,
    compareSemver,
    getInstalledAppVersion,
    evaluateRemoteVersion,
    evaluatePublishedAndroidRelease,
    showAppUpdatePopup,
    checkRemoteAppUpdate
  });
})(typeof window !== 'undefined' ? window : globalThis);
