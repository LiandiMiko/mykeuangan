// @depends-on: ui-state.js
/* global DB, escapeHtmlJS, renderHtml, t, mkActionAttrs */
/* ============================================================
   INSTRUMENTASI AKTIVASI ANONIM (langkah 8 Catat Cepat, F7)

   Yang dihitung: 8 langkah funnel, maks 1x per perangkat
   (penanda lokal di localStorage, TIDAK pernah terkirim).
   Yang dikirim: HANYA nama langkah, lewat fetch polos dengan
   anon key publik — BUKAN sesi/JWT akun, tanpa cookie — jadi
   permintaan tidak membawa identitas akun. Server hanya
   menambah hitungan (hari WIB, langkah) di activation_counts
   (migrasi 20261210030000); tidak ada user_id/email/IP/device
   id/isi keuangan yang disimpan. Tanpa pihak ketiga.

   Bawaan MENYALA (opt-out) karena yang dikirim murni hitungan
   agregat tanpa identitas dan diungkap di Privasi §7; sakelar
   di Pengaturan menghentikannya sepenuhnya dan mudah
   ditemukan (kartu Privasi). Mematikan = langkah yang lewat
   selama mati ditandai diam-diam, tidak dikirim retroaktif
   bila dinyalakan lagi.

   Mode demo tidak mengirim apa pun dari dalam demo. Satu
   pengecualian jujur: klik "Coba Demo" di layar masuk dihitung
   SEBELUM demo dimulai (itu langkah funnel-nya); sesudah masuk
   demo, tidak ada kiriman lagi.

   Pengguna lama tidak mengotori funnel: observasi data pertama
   di perangkat ini menjadi baseline diam (langkah yang sudah
   terpenuhi ditandai tanpa kirim); hanya transisi baru yang
   dihitung. Gagal kirim (offline/migrasi belum terpasang)
   tidak menandai langkah — dicoba lagi pada pemicu berikut.
   ============================================================ */
(function (root) {
  'use strict';

  const ACTIVATION_STEPS = [
    'app_open', 'demo_start', 'signup_done', 'first_wallet',
    'first_transaction', 'activated', 'first_template_use',
    'telegram_connected'
  ];
  const STATE_KEY = 'mk_activation_v1';
  const OPTOUT_KEY = 'mk_activation_optout';

  function storage() {
    try { return root.localStorage || null; } catch (_) { return null; }
  }
  function readState() {
    const fallback = { counted: [], baseline: false, telegramBaseline: false };
    const ls = storage();
    if (!ls) return fallback;
    try {
      const raw = JSON.parse(ls.getItem(STATE_KEY) || 'null');
      if (!raw || typeof raw !== 'object') return fallback;
      return {
        counted: Array.isArray(raw.counted)
          ? raw.counted.filter((s) => ACTIVATION_STEPS.includes(s)) : [],
        baseline: Boolean(raw.baseline),
        telegramBaseline: Boolean(raw.telegramBaseline)
      };
    } catch (_) { return fallback; }
  }
  function writeState(state) {
    const ls = storage();
    if (!ls) return;
    try { ls.setItem(STATE_KEY, JSON.stringify(state)); } catch (_) { /* penuh/diblokir: abaikan */ }
  }
  function isOptedOut() {
    const ls = storage();
    if (!ls) return true; // tanpa penyimpanan lokal, jangan kirim apa pun
    try { return ls.getItem(OPTOUT_KEY) === '1'; } catch (_) { return true; }
  }
  function setOptedOut(off) {
    const ls = storage();
    if (!ls) return;
    try {
      if (off) ls.setItem(OPTOUT_KEY, '1');
      else ls.removeItem(OPTOUT_KEY);
    } catch (_) { /* abaikan */ }
  }
  function isDemo() { return Boolean(root.__mkDemoMode); }

  // Payload + header pengiriman. Diekspos untuk tes: buktikan
  // tidak ada identitas di dalamnya. Kunci publik yang sama untuk
  // semua orang, bukan token sesi. Kunci format baru
  // (sb_publishable_...) BUKAN JWT: kirim hanya lewat header
  // apikey — Authorization Bearer akan ditolak sebagai JWT tidak
  // valid. Anon key legacy mempertahankan header lama.
  function buildActivationRequest(step, cfg) {
    const url = String((cfg && cfg.SUPABASE_URL) || '').replace(/\/+$/, '');
    const anonKey = String((cfg && (cfg.SUPABASE_PUBLISHABLE_KEY || cfg.SUPABASE_ANON_KEY)) || '');
    if (!ACTIVATION_STEPS.includes(step)) return null;
    if (!/^https:\/\/[^\s/]+$/.test(url) || !anonKey
      || url.includes('GANTI-') || anonKey.includes('GANTI-')
      || anonKey.indexOf('sb_secret_') === 0) return null;
    return {
      url: url + '/rest/v1/rpc/count_activation_step',
      init: {
        method: 'POST',
        headers: Object.assign(
          { apikey: anonKey },
          anonKey.indexOf('sb_publishable_') === 0
            ? {}
            : { Authorization: 'Bearer ' + anonKey },
          { 'Content-Type': 'application/json', Prefer: 'return=minimal' }
        ),
        body: JSON.stringify({ p_step: step }),
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        keepalive: true
      }
    };
  }

  const inFlight = new Set();
  // deps hanya untuk tes: { fetchFn, cfg, demo }
  async function countActivationStep(step, deps) {
    if (!ACTIVATION_STEPS.includes(step)) return 'unknown-step';
    const d = deps || {};
    const demo = d.demo !== undefined ? Boolean(d.demo) : isDemo();
    // Di dalam demo tidak ada kiriman; demo_start dikirim dari
    // klik layar masuk SEBELUM mode demo menyala.
    if (demo) return 'demo';
    const state = readState();
    if (state.counted.includes(step)) return 'already-counted';
    if (isOptedOut()) {
      // Tandai diam-diam: tidak dikirim sekarang, tidak pula
      // retroaktif bila sakelar dinyalakan lagi nanti.
      state.counted.push(step);
      writeState(state);
      return 'opted-out';
    }
    if (inFlight.has(step)) return 'in-flight';
    const req = buildActivationRequest(step, d.cfg || root.APP_CONFIG);
    if (!req) return 'no-config';
    const fetchFn = d.fetchFn || (typeof root.fetch === 'function' ? root.fetch.bind(root) : null);
    if (!fetchFn) return 'no-fetch';
    inFlight.add(step);
    try {
      const res = await fetchFn(req.url, req.init);
      if (!res || !res.ok) return 'send-failed';
      const fresh = readState();
      if (!fresh.counted.includes(step)) fresh.counted.push(step);
      writeState(fresh);
      return 'sent';
    } catch (_) {
      return 'send-failed';
    } finally {
      inFlight.delete(step);
    }
  }

  // Langkah yang terpenuhi dari potret data akun. Aktivasi =
  // transaksi pertama + satu dompet bersaldo awal (>0).
  function satisfiedDataSteps(data) {
    const wallets = data && Array.isArray(data.wallets) ? data.wallets : [];
    const txs = data && Array.isArray(data.transactions) ? data.transactions : [];
    const steps = [];
    if (wallets.length) steps.push('first_wallet');
    if (txs.length) steps.push('first_transaction');
    if (txs.length && wallets.some((w) => Number(w && w.openingBalance) > 0)) {
      steps.push('activated');
    }
    return steps;
  }

  // Observasi sesudah data dimuat/direfresh (akun asli saja).
  // Observasi pertama = baseline diam supaya pengguna lama yang
  // baru update tidak terhitung sebagai pengguna baru.
  function observeActivationData(data, deps) {
    const d = deps || {};
    const demo = d.demo !== undefined ? Boolean(d.demo) : isDemo();
    if (demo) return [];
    const satisfied = satisfiedDataSteps(data);
    const state = readState();
    if (!state.baseline) {
      satisfied.forEach((s) => {
        if (!state.counted.includes(s)) state.counted.push(s);
      });
      state.baseline = true;
      writeState(state);
      return [];
    }
    const fresh = satisfied.filter((s) => !state.counted.includes(s) && !inFlight.has(s));
    fresh.forEach((s) => { countActivationStep(s, d); });
    return fresh;
  }

  // Bot Telegram: status terhubung pertama yang terlihat di
  // perangkat ini = baseline diam (bisa pengguna lama); hanya
  // transisi belum-terhubung -> terhubung yang dihitung.
  function observeTelegramConnected(connected, deps) {
    const d = deps || {};
    const demo = d.demo !== undefined ? Boolean(d.demo) : isDemo();
    if (demo) return 'demo';
    const state = readState();
    if (!state.telegramBaseline) {
      state.telegramBaseline = true;
      if (connected && !state.counted.includes('telegram_connected')) {
        state.counted.push('telegram_connected');
      }
      writeState(state);
      return 'baseline';
    }
    if (!connected) return 'not-connected';
    countActivationStep('telegram_connected', d);
    return 'counted';
  }

  function actT(key, fallback) {
    if (typeof t === 'function') {
      const v = t(key);
      if (v && v !== key) return v;
    }
    return fallback;
  }

  function renderActivationSettings() {
    const el = typeof document !== 'undefined'
      ? document.getElementById('activationSettingsPanel') : null;
    if (!el) return;
    const on = !isOptedOut();
    const label = on
      ? actT('activation.on', 'Nyala')
      : actT('activation.off', 'Mati');
    const html = `<div class="px-4 sm:px-5 py-3">
      <span class="flex items-center gap-3">
        <span class="w-10 h-10 rounded-xl bg-brand/10 text-brand dark:text-brand-ink flex items-center justify-center shrink-0"><i class="ph ph-chart-bar text-lg" aria-hidden="true"></i></span>
        <span class="flex-1 min-w-0">
          <span class="block text-sm font-bold text-slate-800 dark:text-white">${escapeHtmlJS(actT('activation.title', 'Hitungan Aktivasi Anonim'))}</span>
          <span class="block text-xs text-slate-500 dark:text-slate-400">${escapeHtmlJS(actT('activation.how', 'Kami hanya menghitung berapa perangkat yang mencapai langkah awal (mis. dompet pertama, transaksi pertama) supaya tahu di mana pengguna baru berhenti. Yang terkirim hanya nama langkahnya — tanpa nama, email, isi keuangan, nominal, atau identitas akun, dan tidak ke pihak ketiga. Matikan kapan saja; tidak ada fitur yang berkurang.'))}</span>
          ${isDemo() ? `<span class="block text-xs text-slate-500 dark:text-slate-400 mt-1">${escapeHtmlJS(actT('activation.demo', 'Mode demo tidak mengirim hitungan apa pun.'))}</span>` : ''}
        </span>
        <button type="button" ${mkActionAttrs('toggleActivationCounts', [])} aria-pressed="${on ? 'true' : 'false'}"
          aria-label="${escapeHtmlJS(actT('activation.title', 'Hitungan Aktivasi Anonim'))}: ${escapeHtmlJS(label)}"
          class="min-h-11 px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 shrink-0 ${on
            ? 'bg-brand text-white hover:bg-brand-hover'
            : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200'}">
          <i class="ph ${on ? 'ph-chart-bar' : 'ph-eye-slash'} text-base" aria-hidden="true"></i>${escapeHtmlJS(label)}
        </button>
      </span>
    </div>`;
    if (typeof renderHtml === 'function') renderHtml(el, html);
    else el.innerHTML = html;
  }

  function toggleActivationCounts() {
    setOptedOut(!isOptedOut());
    renderActivationSettings();
  }

  const api = {
    ACTIVATION_STEPS, STATE_KEY, OPTOUT_KEY,
    buildActivationRequest, countActivationStep,
    satisfiedDataSteps, observeActivationData,
    observeTelegramConnected, isOptedOut, setOptedOut,
    renderActivationSettings, toggleActivationCounts
  };
  root.mkActivation = api;
  root.renderActivationSettings = renderActivationSettings;
  root.toggleActivationCounts = toggleActivationCounts;
  root.__mkFeat = root.__mkFeat || {};
  root.__mkFeat.activation = api;

  // Buka aplikasi pertama kali di perangkat ini. Modul dimuat
  // di akhir body; hitungan gagal (offline dsb.) tidak menandai
  // langkah, jadi kunjungan berikutnya mencoba lagi.
  if (typeof document !== 'undefined' && storage()) {
    // Ditunda sebentar: hitungan tidak boleh menahan muat
    // aplikasi (dan tidak ikut antrean networkidle E2E).
    root.setTimeout(() => countActivationStep('app_open'), 50); // U32: jangan kalah dari klik demo cepat
  }
})(typeof window !== 'undefined' ? window : globalThis);
