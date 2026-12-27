// Pencatat error klien (v3.28, migrasi 20261227130000_client_errors).
//
// Menangkap window 'error' dan 'unhandledrejection', lalu mengirim
// ringkasan ke RPC log_client_error. Dimuat di WEB_MODULES (build.mjs)
// supaya listener terpasang sebelum modul UI berjalan; pengiriman
// menunggu klien Supabase (window.__mkSb.sb) dan sesi login
// (window.__mkAuthUserId) siap.
//
// Batas:
//   * tanpa PII: email, token mirip JWT, string acak panjang, deret
//     angka >= 4 digit di pesan (nominal), dan query/fragmen URL dibuang
//     sebelum dikirim (server menyaring ulang dengan aturan yang sama);
//     stack hanya menyimpan baris frame (baris "Nama: pesan" V8 dibuang);
//     tidak ada isi transaksi, user agent, atau isi DB;
//   * dedupe per sidik jari 10 menit, sampling SAMPLE_RATE per kejadian,
//     maksimal MAX_PER_SESSION kiriman per sesi halaman;
//   * no-op saat anon (belum login), offline (antre maksimal 10 lalu
//     dikirim saat online), atau bila RPC menolak/belum ada (dimatikan
//     untuk sisa sesi, tanpa retry beruntun);
//   * error di dalam pencatat sendiri ditelan, tidak memicu laporan baru.
(function (root) {
  'use strict';
  if (!root || root.__mkClientErrorReporter) return;

  const SAMPLE_RATE = (() => {
    const v = Number(root.APP_CONFIG && root.APP_CONFIG.CLIENT_ERROR_SAMPLE_RATE);
    return Number.isFinite(v) && v >= 0 && v <= 1 ? v : 0.5;
  })();
  const MAX_PER_SESSION = 20;
  const MAX_QUEUE = 10;
  const DEDUPE_MS = 10 * 60 * 1000;
  const FLUSH_DELAY_MS = 3000;
  const MAX_FALSE_STREAK = 3;
  const MAX_WAIT_ROUNDS = 5;
  const IGNORED = [
    /^Script error\.?$/i,
    /ResizeObserver loop/i,
    /^Non-Error promise rejection captured/i,
  ];
  const EXTENSION_URL = /^(chrome|moz|safari|ms-browser)-extension:\/\//i;

  const state = {
    queue: [],
    seen: new Map(),
    sent: 0,
    falseStreak: 0,
    waitRounds: 0,
    disabled: false,
    sending: false,
    timer: null,
  };

  function scrub(text, max, digits) {
    if (text == null) return null;
    let v = String(text).slice(0, 8000);
    v = v.replace(/([a-z][a-z0-9+.-]*:\/\/[^\s?#)'"]*)[?#][^\s)'"]*/gi, '$1');
    v = v.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]');
    v = v.replace(/eyJ[A-Za-z0-9_-]{8,}(\.[A-Za-z0-9_-]+){1,2}/g, '[token]');
    v = v.replace(/[A-Za-z0-9_-]{32,}/g, '[token]');
    if (digits) v = v.replace(/[0-9][0-9.,]{2,}[0-9]/g, '[n]');
    v = v.trim();
    return v ? v.slice(0, max) : null;
  }

  // Hanya baris frame: V8 "    at fn (url:1:2)", Firefox/Safari
  // "fn@url:1:2". Baris pertama stack V8 adalah "Nama: pesan" mentah
  // (belum disaring) dan teks bebas lain tidak boleh ikut terkirim.
  // Sama dengan public.client_error_stack_frames di server.
  function stackFrames(stack) {
    if (stack == null) return null;
    const frames = String(stack).slice(0, 8000).replace(/\r/g, '').split('\n')
      .filter((l) => /^\s+at\s|^\S*@\S*:\d+:\d+$/.test(l));
    return frames.length ? frames.join('\n') : null;
  }

  function fingerprint(parts) {
    let h = 0x811c9dc5;
    const s = parts.join('|');
    for (let i = 0; i < s.length; i += 1) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(16);
  }

  function appVersion() {
    try {
      const meta = root.document && root.document.querySelector('meta[name="app-version"]');
      return meta ? String(meta.getAttribute('content') || '').slice(0, 32) : null;
    } catch (_) {
      return null;
    }
  }

  function platform() {
    try {
      const p = root.Capacitor && typeof root.Capacitor.getPlatform === 'function' ? root.Capacitor.getPlatform() : 'web';
      return p === 'android' || p === 'ios' ? p : 'web';
    } catch (_) {
      return 'web';
    }
  }

  function isOnline() {
    return !(root.navigator && root.navigator.onLine === false);
  }

  function signedIn() {
    return typeof root.__mkAuthUserId === 'string' && root.__mkAuthUserId !== '';
  }

  function client() {
    const sb = root.__mkSb && root.__mkSb.sb;
    return sb && typeof sb.rpc === 'function' ? sb : null;
  }

  function capture(kind, message, stack, source, line, col) {
    try {
      if (state.disabled || state.sent >= MAX_PER_SESSION) return false;
      const rawMessage = String(message == null ? '' : message);
      if (!rawMessage.trim() || IGNORED.some((re) => re.test(rawMessage))) return false;
      if (source && EXTENSION_URL.test(String(source))) return false;
      if (stack && /client-error-reporter/.test(String(stack))) return false;
      const msg = scrub(rawMessage, 300, true);
      if (!msg) return false;
      const src = scrub(source, 200, false);
      const fp = fingerprint([kind, msg, src || '', line || 0]);
      const now = Date.now();
      const last = state.seen.get(fp);
      if (last && now - last < DEDUPE_MS) return false;
      state.seen.set(fp, now);
      if (Math.random() >= SAMPLE_RATE) return false;
      state.queue.push({
        p_kind: kind,
        p_message: msg,
        p_stack: scrub(stackFrames(stack), 2000, false),
        p_source: src,
        p_line: Number.isInteger(line) ? line : null,
        p_col: Number.isInteger(col) ? col : null,
        p_app_version: appVersion(),
        p_platform: platform(),
        p_fingerprint: fp,
      });
      while (state.queue.length > MAX_QUEUE) state.queue.shift();
      schedule();
      return true;
    } catch (_) {
      return false;
    }
  }

  function schedule() {
    if (state.timer || state.disabled) return;
    state.timer = setTimeout(() => {
      state.timer = null;
      flush();
    }, FLUSH_DELAY_MS);
  }

  async function flush() {
    if (state.sending || state.disabled || !state.queue.length) return;
    if (!isOnline()) return;
    const sb = client();
    if (!signedIn() || !sb) {
      // Sesi/klien belum pulih (awal muat): tunggu beberapa putaran.
      // Tetap anon sesudahnya = laporan dibuang, tidak dikirim.
      state.waitRounds += 1;
      if (state.waitRounds > MAX_WAIT_ROUNDS) state.queue.length = 0;
      else schedule();
      return;
    }
    state.waitRounds = 0;
    state.sending = true;
    try {
      while (state.queue.length && !state.disabled && state.sent < MAX_PER_SESSION && isOnline()) {
        const item = state.queue.shift();
        let res;
        try {
          res = await sb.rpc('log_client_error', item);
        } catch (_) {
          state.disabled = true;
          break;
        }
        if (res && res.error) {
          // RPC belum terpasang, izin ditolak, atau sesi tidak valid:
          // berhenti untuk sisa sesi supaya tidak mengulang permintaan gagal.
          state.disabled = true;
          break;
        }
        state.sent += 1;
        if (res && res.data === false) {
          state.falseStreak += 1;
          if (state.falseStreak >= MAX_FALSE_STREAK) state.disabled = true;
        } else {
          state.falseStreak = 0;
        }
      }
    } finally {
      state.sending = false;
    }
    if (state.disabled) state.queue.length = 0;
  }

  function onError(event) {
    if (!event) return;
    const err = event.error;
    capture(
      'error',
      (err && err.message) || event.message,
      err && err.stack,
      event.filename,
      event.lineno,
      event.colno,
    );
  }

  function onRejection(event) {
    if (!event) return;
    const reason = event.reason;
    const message = reason && typeof reason === 'object'
      ? (reason.message || reason.name || 'Unhandled rejection')
      : String(reason);
    capture('unhandledrejection', message, reason && reason.stack, null, null, null);
  }

  if (typeof root.addEventListener === 'function') {
    root.addEventListener('error', onError);
    root.addEventListener('unhandledrejection', onRejection);
    root.addEventListener('online', () => { flush(); });
  }

  root.__mkClientErrorReporter = { capture, flush, scrub, stackFrames, fingerprint, state };
})(typeof window !== 'undefined' ? window : globalThis);
