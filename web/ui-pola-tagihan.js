// @depends-on: error-messages.js, finance-analysis-core.js, ui-state.js, ui-recurring.js
/* global DB, escapeHtmlJS, renderHtml, mkActionAttrs, formatRupiah, t, localToday */
/* ============================================================
   POLA TAGIHAN → JADWAL — Gelombang 4 v3.31 (dimuat malas)

   Mendeteksi tagihan bulanan dari riwayat PENGELUARAN: catatan
   (atau kategori) yang sama muncul >= 3 bulan BERTURUT-TURUT di
   tanggal yang mirip (±3 hari) dengan nominal stabil (±10% dari
   median). Usulan tampil di Budgeting › Tagihan: "Sepertinya kamu
   bayar <X> tiap tanggal ~N". "Jadikan jadwal" hanya MEMBUKA form
   jadwal rutin yang sudah ada (ui-recurring.js openRecurringForm)
   terisi pola; jadwal lahir lewat api_saveRecurring sesudah
   pengguna menekan Simpan. "Abaikan" disimpan di localStorage per
   akun. Tidak ada transaksi atau jadwal yang ditulis otomatis.

   Aturan tanggal (dikunci tests/v331-pola-tagihan.test.js):
   - semua hitungan memakai komponen ISO + Date.UTC, jadi hasil
     sama di WIB maupun UTC;
   - tiap kemunculan ditambatkan ke bulan target TERDEKAT (bulan
     itu, sebelumnya, atau sesudahnya): bayar 30 Jan untuk tagihan
     ~tgl 1 dihitung milik Februari (batas bulan);
   - tanggal target di-clamp ke panjang bulan: pola tgl 31 jatuh
     28/29 Feb, 30 Apr (akhir bulan);
   - pola yang sudah punya jadwal di DB.recurring (aktif maupun
     dijeda) atau sudah ditandai langganan tidak diusulkan.
   ============================================================ */
(function (root) {
  'use strict';

  const DAY_TOL = 3;
  const NOMINAL_TOL = 0.10;
  const MIN_MONTHS = 3;
  const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
  const MONTH_WORDS = /\b(januari|februari|maret|april|mei|juni|juli|agustus|september|oktober|november|desember|jan|feb|mar|apr|jun|jul|agu|agt|aug|sep|sept|okt|oct|nov|des|dec|bulan|bln|periode)\b/g;

  function coreOf(opts) { return (opts && opts.core) || root.FinanceAnalysisCore || null; }

  function parseIso(v) {
    const m = ISO_DAY.exec(String(v || '').slice(0, 10));
    if (!m) return null;
    const y = Number(m[1]); const mo = Number(m[2]); const d = Number(m[3]);
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    if (new Date(Date.UTC(y, mo - 1, d)).getUTCDate() !== d) return null;
    return { y, m: mo, d, idx: y * 12 + (mo - 1), ms: Date.UTC(y, mo - 1, d) };
  }
  function daysInMonthIdx(idx) {
    const y = Math.floor(idx / 12); const m = (idx % 12) + 1;
    return new Date(Date.UTC(y, m, 0)).getUTCDate();
  }
  // Tanggal target pola hari ke-D di bulan idx (D di-clamp ke panjang bulan).
  function targetMs(idx, day) {
    const y = Math.floor(idx / 12); const m = idx % 12;
    return Date.UTC(y, m, Math.min(day, daysInMonthIdx(idx)));
  }
  function isoOf(ms) { return new Date(ms).toISOString().slice(0, 10); }
  // Hari ini menurut jam perangkat (komponen lokal, bukan UTC).
  function deviceToday() {
    if (typeof localToday === 'function') return localToday();
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function monthKeyOf(idx) { return Math.floor(idx / 12) + '-' + String((idx % 12) + 1).padStart(2, '0'); }
  function median(values) {
    const s = values.slice().sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  }

  // Catatan dinormalkan: huruf kecil, tanpa angka/tanda baca/nama
  // bulan ("Listrik Jan 2026" == "listrik feb"). Terlalu pendek = kosong.
  function normalizeBillNote(note) {
    const s = String(note || '')
      .replace(/\(rutin\)\s*$/i, '')
      .toLocaleLowerCase()
      .replace(/[0-9]+/g, ' ')
      .replace(/[^a-zà-ÿ\s]/gi, ' ')
      .replace(MONTH_WORDS, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return s.length >= 3 ? s : '';
  }

  function eligibleTx(tx, today, wallets, core) {
    if (!tx || tx.tipe !== 'Pengeluaran') return false;
    const p = parseIso(tx.tanggal);
    if (!p || String(tx.tanggal).slice(0, 10) > today) return false;
    if (!(Number(tx.nominal) > 0)) return false;
    const kat = String(tx.kategori || '').trim();
    if (!kat || /^transfer\b/i.test(kat)) return false;
    if (core && typeof core.isCountableFlowTx === 'function' && !core.isCountableFlowTx(tx, wallets)) return false;
    if (tx.splitGroupId || tx.split_group_id || tx.transferId || tx.isTransfer) return false;
    const source = String(tx.source || '').toLowerCase();
    if (['recurring', 'transfer', 'split', 'reimburse'].includes(source)) return false;
    const note = String(tx.keterangan || '');
    if (/\[reimburse\b|\[split\b/i.test(note) || /\(rutin\)\s*$/i.test(note.trim())) return false;
    return true;
  }

  // Pola terbaik satu grup untuk satu hari acuan D: tiap kemunculan
  // ditambatkan ke bulan target terdekat (±1 bulan) bila jaraknya
  // <= 3 hari; per bulan dipilih yang paling dekat.
  function anchorByDay(items, day) {
    const byMonth = new Map();
    items.forEach((it) => {
      let best = null;
      for (let k = -1; k <= 1; k += 1) {
        const idx = it.idx + k;
        const dist = Math.round((it.ms - targetMs(idx, day)) / 86400000);
        if (Math.abs(dist) > DAY_TOL) continue;
        if (!best || Math.abs(dist) < Math.abs(best.dist)) best = { idx, dist };
      }
      if (!best) return;
      const cur = byMonth.get(best.idx);
      if (!cur || Math.abs(best.dist) < Math.abs(cur.dist) || (Math.abs(best.dist) === Math.abs(cur.dist) && it.ms > cur.item.ms)) {
        byMonth.set(best.idx, { item: it, dist: best.dist });
      }
    });
    return byMonth;
  }

  // Run bulan berurutan TERAKHIR + sufiks terpanjang (>= 3) yang
  // nominalnya dalam ±10% median — kenaikan harga lama tidak
  // menggagalkan pola yang stabil sesudahnya.
  function latestStableRun(byMonth) {
    const months = Array.from(byMonth.keys()).sort((a, b) => a - b);
    if (!months.length) return null;
    let start = months.length - 1;
    while (start > 0 && months[start - 1] === months[start] - 1) start -= 1;
    const run = months.slice(start);
    for (let from = 0; run.length - from >= MIN_MONTHS; from += 1) {
      const slice = run.slice(from).map((idx) => byMonth.get(idx));
      const med = median(slice.map((e) => e.item.nominal));
      if (slice.every((e) => Math.abs(e.item.nominal - med) <= med * NOMINAL_TOL)) {
        return { months: run.slice(from), entries: slice, median: med };
      }
    }
    return null;
  }

  function mostCommon(values) {
    const count = new Map();
    let best = ''; let bestN = 0;
    values.forEach((v) => {
      if (!v) return;
      const n = (count.get(v) || 0) + 1;
      count.set(v, n);
      if (n >= bestN) { best = v; bestN = n; }
    });
    return best;
  }

  function evaluateGroup(group, todayP) {
    const items = group.items;
    if (items.length < MIN_MONTHS) return null;
    const days = Array.from(new Set(items.map((it) => it.d))).sort((a, b) => a - b);
    let best = null;
    days.forEach((day) => {
      const byMonth = anchorByDay(items, day);
      if (byMonth.size < MIN_MONTHS) return;
      const run = latestStableRun(byMonth);
      if (!run) return;
      const lastIdx = run.months[run.months.length - 1];
      // Masih berjalan: kemunculan terakhir bulan lalu atau sesudahnya.
      if (lastIdx < todayP.idx - 1) return;
      // Belanja sering (kopi harian, kategori umum) bukan tagihan:
      // kemunculan lain di rentang run maks satu per bulan rata-rata.
      const spanFrom = targetMs(run.months[0], day) - DAY_TOL * 86400000;
      const spanTo = targetMs(lastIdx, day) + DAY_TOL * 86400000;
      const extra = items.filter((it) => it.ms >= spanFrom && it.ms <= spanTo).length - run.months.length;
      if (extra > run.months.length) return;
      const spread = run.entries.reduce((a, e) => a + Math.abs(e.dist), 0);
      const cand = { day, run, spread, extra };
      if (!best || run.months.length > best.run.months.length ||
        (run.months.length === best.run.months.length && (extra < best.extra ||
          (extra === best.extra && spread < best.spread)))) {
        best = cand;
      }
    });
    if (!best) return null;
    const entries = best.run.entries.map((e) => e.item);
    const last = entries[entries.length - 1];
    const lastIdx = best.run.months[best.run.months.length - 1];
    // "Akhir bulan" hanya bila tiap bayar jatuh tepat di hari terakhir
    // bulannya (31/28-29/30); tgl 30 rutin tetap "~30" (Feb di-clamp).
    const endOfMonth = best.day >= 28 && entries.every((it) => it.d === daysInMonthIdx(it.idx));
    const dayOfMonth = endOfMonth ? 31 : best.day;
    let nextIdx = Math.max(lastIdx + 1, todayP.idx);
    if (targetMs(nextIdx, dayOfMonth) < todayP.ms) nextIdx += 1;
    const keterangan = entries.map((it) => it.keterangan).filter(Boolean).pop() || '';
    const kategori = mostCommon(entries.map((it) => it.kategori)) || last.kategori;
    const med = best.run.median;
    // Simpangan nominal terbesar (0..0,1): tagihan tetap (BPJS, kos)
    // diurutkan di atas belanja bulanan yang kebetulan stabil.
    const deviation = med > 0 ? Math.max(...entries.map((it) => Math.abs(it.nominal - med) / med)) : 0;
    return {
      key: group.key,
      noteKey: group.noteKey,
      categoryKey: String(kategori).trim().toLocaleLowerCase(),
      kategori,
      keterangan,
      name: keterangan || kategori,
      nominal: Math.round(best.run.median),
      dayOfMonth,
      endOfMonth,
      months: best.run.months.length,
      deviation: Math.round(deviation * 1000) / 1000,
      spread: best.spread,
      firstMonth: monthKeyOf(best.run.months[0]),
      lastMonth: monthKeyOf(lastIdx),
      lastDate: last.tanggal,
      nextDate: isoOf(targetMs(nextIdx, dayOfMonth)),
      walletId: mostCommon(entries.map((it) => it.walletId))
    };
  }

  function nominalNear(a, b) {
    const base = Math.max(Number(a) || 0, Number(b) || 0);
    return base > 0 && Math.abs((Number(a) || 0) - (Number(b) || 0)) <= base * NOMINAL_TOL;
  }

  // Sudah ada jadwal (aktif atau dijeda) / tanda langganan untuk pola
  // ini: catatan sama, atau kategori sama dengan nominal ±10%.
  function matchesExisting(cand, list) {
    return list.some((r) => {
      if (r.noteKey && cand.noteKey && r.noteKey === cand.noteKey) return true;
      return r.categoryKey === cand.categoryKey && nominalNear(r.nominal, cand.nominal);
    });
  }

  function detectBillPatterns(transactions, recurringList, options) {
    const opts = options && typeof options === 'object' ? options : {};
    const core = coreOf(opts);
    const today = parseIso(opts.today) ? String(opts.today).slice(0, 10) : deviceToday();
    const todayP = parseIso(today);
    const wallets = Array.isArray(opts.wallets) ? opts.wallets : [];
    const dismissed = new Set((Array.isArray(opts.dismissedKeys) ? opts.dismissedKeys : []).map(String));
    const limit = Math.max(1, Math.min(10, Math.trunc(Number(opts.limit) || 3)));
    const noteGroups = new Map();
    const catGroups = new Map();
    (Array.isArray(transactions) ? transactions : []).forEach((tx) => {
      if (!eligibleTx(tx, today, wallets, core)) return;
      const p = parseIso(tx.tanggal);
      const kategori = String(tx.kategori || '').trim();
      const noteKey = normalizeBillNote(tx.keterangan);
      const item = {
        tanggal: String(tx.tanggal).slice(0, 10), y: p.y, m: p.m, d: p.d, idx: p.idx, ms: p.ms,
        nominal: Number(tx.nominal) || 0, kategori,
        keterangan: String(tx.keterangan || '').trim(), walletId: String(tx.walletId || '')
      };
      const catKey = kategori.toLocaleLowerCase();
      if (noteKey) {
        const k = 'bill|n:' + noteKey;
        if (!noteGroups.has(k)) noteGroups.set(k, { key: k, noteKey, items: [] });
        noteGroups.get(k).items.push(item);
      }
      const ck = 'bill|c:' + catKey;
      if (!catGroups.has(ck)) catGroups.set(ck, { key: ck, noteKey: '', items: [] });
      catGroups.get(ck).items.push(item);
    });
    const existing = (Array.isArray(recurringList) ? recurringList : [])
      .filter((r) => r && r.tipe !== 'Pemasukan')
      .map((r) => ({
        noteKey: normalizeBillNote(r.keterangan),
        categoryKey: String(r.kategori || '').trim().toLocaleLowerCase(),
        nominal: Number(r.nominal) || 0
      }));
    (Array.isArray(opts.subscriptions) ? opts.subscriptions : []).forEach((s) => {
      if (!s) return;
      existing.push({
        noteKey: normalizeBillNote(s.keterangan || s.name),
        categoryKey: String(s.kategori || '').trim().toLocaleLowerCase(),
        nominal: Number(s.nominal) || 0
      });
    });
    const out = [];
    const noteCats = new Set();
    noteGroups.forEach((g) => {
      const c = evaluateGroup(g, todayP);
      if (!c) return;
      noteCats.add(c.categoryKey);
      if (dismissed.has(c.key) || matchesExisting(c, existing)) return;
      out.push(c);
    });
    // Pola kategori hanya bila tidak ada pola catatan di kategori
    // itu (catatan lebih spesifik; satu tagihan tidak diusulkan dua kali).
    catGroups.forEach((g) => {
      const c = evaluateGroup(g, todayP);
      if (!c || noteCats.has(c.categoryKey)) return;
      if (dismissed.has(c.key) || matchesExisting(c, existing)) return;
      // Catatan di pola kategori beragam: jangan isi form dengan satu
      // catatan acak; nama tampil = kategori.
      c.name = c.kategori;
      c.keterangan = '';
      out.push(c);
    });
    // Urutan: lebih banyak bulan (jenuh di 6), nominal paling tetap,
    // tanggal paling rapat, nominal terbesar, lalu nama (stabil).
    out.sort((a, b) => Math.min(b.months, 6) - Math.min(a.months, 6) || a.deviation - b.deviation ||
      a.spread - b.spread || b.nominal - a.nominal || String(a.name).localeCompare(String(b.name)));
    return out.slice(0, limit);
  }

  /* ---------------- UI (Budgeting › Tagihan) ---------------- */

  let shown = [];
  let covered = [];
  let coverSig = '';

  function dismissedKey() {
    const uid = root.__mkAuthUserId || (root.__mkDemoMode ? 'demo' : 'anon');
    return 'mk_bill_pattern_dismissed:' + encodeURIComponent(String(uid));
  }
  function readDismissed() {
    try {
      const arr = JSON.parse((root.localStorage && root.localStorage.getItem(dismissedKey())) || '[]');
      return Array.isArray(arr) ? arr.map(String) : [];
    } catch (_) { return []; }
  }

  function fillTpl(str, vars) {
    return String(str || '').replace(/\{(\w+)\}/g, (m, k) => (vars && vars[k] !== undefined ? String(vars[k]) : m));
  }
  function monthRangeText(c) {
    const fmt = (key) => {
      const [y, m] = key.split('-').map(Number);
      const name = typeof root.getMonthShort === 'function' ? root.getMonthShort(m - 1) : key;
      return name + ' ' + y;
    };
    return fmt(c.firstMonth) + ' – ' + fmt(c.lastMonth);
  }

  // Menutup kartu rekomendasi umum (ui-recurring.js) yang membahas
  // tagihan yang sama, supaya satu tagihan tidak muncul di dua kartu.
  function mkBillPatternCovers(c) {
    if (!c || c.tipe === 'Pemasukan' || !covered.length) return false;
    const noteKey = normalizeBillNote(c.keterangan);
    const catKey = String(c.kategori || '').trim().toLocaleLowerCase();
    return covered.some((p) => (p.noteKey && noteKey && p.noteKey === noteKey) ||
      (p.categoryKey === catKey && nominalNear(p.nominal, c.nominal)));
  }

  function renderBillPatternSuggestions() {
    const el = document.getElementById('billPatternSuggestions');
    if (!el) return;
    const db = (typeof DB !== 'undefined' && DB) || {};
    if (!root.isDataReady) { el.classList.add('hide'); renderHtml(el, ''); return; }
    const tracker = db.subscriptionTracker && Array.isArray(db.subscriptionTracker.confirmed) ? db.subscriptionTracker.confirmed : [];
    const today = typeof localToday === 'function' ? localToday() : undefined;
    // Semua pola (termasuk yang diabaikan) menutup kartu rekomendasi
    // umum: mengabaikan usulan di sini tidak memunculkan kartu kembar
    // di sana. Cache per versi data (mkAgg kosong tiap data berubah).
    const compute = () => detectBillPatterns(db.transactions || [], db.recurring || [], {
      today, wallets: db.wallets || [], subscriptions: tracker, dismissedKeys: [], limit: 10
    });
    covered = root.mkAgg ? root.mkAgg.get('billPatterns|' + today, compute) : compute();
    const dismissed = new Set(readDismissed());
    shown = covered.filter((c) => !dismissed.has(c.key)).slice(0, 3);
    const sig = covered.map((c) => c.key + ':' + c.nominal).join('|');
    if (sig !== coverSig) {
      coverSig = sig;
      if (typeof root.renderRecurringRecommendations === 'function') {
        try { root.renderRecurringRecommendations(); } catch (_) { /* kartu umum tetap seperti semula */ }
      }
    }
    if (!shown.length) { el.classList.add('hide'); renderHtml(el, ''); return; }
    el.classList.remove('hide');
    const cards = shown.map((c, idx) => {
      const lead = c.endOfMonth
        ? fillTpl(t('bill.reco_lead_eom'), { name: c.name })
        : fillTpl(t('bill.reco_lead'), { name: c.name, day: c.dayOfMonth });
      const meta = [
        formatRupiah(c.nominal).replace(',00', ''),
        fillTpl(t('bill.reco_months'), { n: c.months, range: monthRangeText(c) }),
        c.kategori
      ].join(' · ');
      return `
        <article class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col gap-3">
          <div class="flex items-start gap-3 min-w-0">
            <span class="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 flex items-center justify-center shrink-0"><i class="ph ph-receipt text-lg" aria-hidden="true"></i></span>
            <div class="min-w-0">
              <p class="text-sm font-bold text-slate-800 dark:text-white break-words">${escapeHtmlJS(lead)}</p>
              <p class="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums break-words">${escapeHtmlJS(meta)}</p>
            </div>
          </div>
          <div class="flex flex-wrap gap-2">
            <button type="button" ${mkActionAttrs('acceptBillPattern', [idx])} class="min-h-11 px-4 py-2 rounded-xl bg-brand text-white text-xs font-bold hover:bg-brand-hover inline-flex items-center gap-1.5 transition-colors"><i class="ph ph-calendar-check text-base" aria-hidden="true"></i>${escapeHtmlJS(t('bill.reco_accept'))}</button>
            <button type="button" ${mkActionAttrs('dismissBillPattern', [c.key])} class="min-h-11 px-4 py-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-xs font-bold transition-colors">${escapeHtmlJS(t('bill.reco_dismiss'))}</button>
          </div>
        </article>`;
    }).join('');
    renderHtml(el, `
      <div class="rounded-3xl border border-indigo-200/80 dark:border-indigo-500/25 bg-indigo-50/60 dark:bg-indigo-500/5 p-4 sm:p-5">
        <h4 class="text-sm font-extrabold text-slate-800 dark:text-white flex items-center gap-2"><i class="ph ph-magic-wand text-base text-indigo-700 dark:text-indigo-300" aria-hidden="true"></i>${escapeHtmlJS(t('bill.reco_title'))}</h4>
        <p class="text-xs text-slate-600 dark:text-slate-300 mt-0.5 mb-3">${escapeHtmlJS(t('bill.reco_subtitle'))}</p>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-3">${cards}</div>
      </div>`);
  }

  // Satu ketuk = form jadwal rutin terisi; penyimpanan tetap lewat
  // tombol Simpan form itu (api_saveRecurring, versi + konflik).
  function acceptBillPattern(idx) {
    const c = shown[Number(idx)];
    if (!c || typeof root.openRecurringForm !== 'function') return;
    root.openRecurringForm(null, {
      tipe: 'Pengeluaran', kategori: c.kategori, nominal: c.nominal,
      dayOfMonth: c.dayOfMonth, frequency: 'monthly', intervalCount: 1,
      anchorDate: '', endsOn: '', skippedDates: [],
      keterangan: c.keterangan, isSubscription: false, active: true
    });
  }

  function dismissBillPattern(key) {
    try {
      const next = Array.from(new Set(readDismissed().concat(String(key)))).slice(-200);
      if (root.localStorage) root.localStorage.setItem(dismissedKey(), JSON.stringify(next));
    } catch (_) { /* penyimpanan lokal tidak tersedia: abaikan */ }
    renderBillPatternSuggestions();
  }

  const api = { DAY_TOL, NOMINAL_TOL, MIN_MONTHS, normalizeBillNote, detectBillPatterns };
  root.mkPolaTagihan = api;
  Object.assign(root, {
    renderBillPatternSuggestions,
    acceptBillPattern,
    dismissBillPattern,
    mkBillPatternCovers
  });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
