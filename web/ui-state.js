// @depends-on: error-messages.js (lunak: escapeHtmlJS mendelegasikan ke
// escapeHtml() bila ada, dan memakai fallback lokal bila modul ini dimuat
// sendiri tanpa error-messages.js — lihat komentar di escapeHtmlJS)
/* global FinanceAnalysis, Swal, t, getMonthShort, renderAll, updateDashboardTitle, setTwoToneHeading */
/* ============================================================
   STATE & CORE HELPERS
   ============================================================ */
(function (root) {
  'use strict';

  root.DB = {
    transactions: [],
    categories: { pemasukan: [], pengeluaran: [] },
    entities: { UtangApp: [], UtangPerson: [], Piutang: [] },
    assets: [],
    budgets: [],
    snapshots: [],
    wallets: [],
    transfers: [],
    goals: [],
    recurring: [],
    assetHistory: [],
    goalHistory: [],
    // Gelombang 2: metadata lampiran foto struk per transaksi.
    receiptAttachments: [],
    // Gelombang 5.3 (Q10): periode berjalan dari komponen LOKAL
    // (bukan toISOString/UTC — di WIB awal bulan bisa mundur
    // sebulan). IIFE lokal agar tetap jalan bila modul dimuat
    // sendiri tanpa helper bersama (tes vm lama).
    currentPeriod: (function () { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); })(),
    payrollDay: 28,
    primaryBankWalletId: '',
    // Gelombang 5: kurs manual per pengguna { USD: {rate, updatedAt, source} }
    currencyRates: {},
    // Langkah 2 Catat Cepat: template transaksi per pengguna
    // (settings server; demo = state sesi).
    quickTemplates: [],
    // Langkah 3 Catat Cepat: aturan auto-kategori per pengguna.
    categoryRules: [],
    // Gelombang 2 v3.28: ikon/emoji kategori pilihan pengguna
    // { pengeluaran: {nama: {icon}|{emoji}}, pemasukan: {...} }.
    categoryIcons: { pengeluaran: {}, pemasukan: {} },
    // v3.29: gram per target emas { [goalId]: { grams, ... } }.
    goalGoldGrams: {},
    // v3.40: minimal bayar/bunga dompet kredit { [walletId]: {...} }
    // dan pelacak arisan { [groupId]: grup } (settings server).
    creditWalletMeta: {},
    shoppingPlans: {},
    arisanGroups: {},
    // Langkah 4 Catat Cepat: penanda langganan per pengguna
    // {confirmed, dismissed} (settings server; demo = state sesi).
    subscriptionTracker: { confirmed: [], dismissed: [] },
    // Langkah 5 Catat Cepat: pengaturan zakat per pengguna
    // (harga emas/perak manual, bruto/neto, haul, opt-in
    // pengingat, input maal manual; settings server, demo sesi).
    zakatSettings: null,
    // Langkah 6 Catat Cepat: pengingat opt-in bot Telegram
    // per pengguna (bawaan mati semua; settings server, demo sesi).
    reminderSettings: null,
    // G7: mode privat bot Telegram (setting telegramPrivatePanel).
    telegramPrivatePanel: false
  };

  root.sessionUser = 'User';
  root.sessionRole = 'User';
  root.fpTanggal = null;
  root.fpMonth = null;
  root.isDataReady = false;
  root.hideNominal = localStorage.getItem('hideNominal') === '1';

  const laporanState = {
    page: 0,
    pageSize: 20,
    total: 0,
    period: '',
    requestId: 0,
    dirty: true,
    rows: []
  };
  root.laporanState = laporanState;

  /* ============================================================
     MEMO AGREGAT PER VERSI DATA (tambal lag putaran 2 langkah 2)
     ------------------------------------------------------------
     Agregat berat (saldo dompet, flows, ringkasan budget,
     insights, rollover, forecast, runway, seri grafik) dulu
     memindai seluruh transaksi SETIAP panel yang membutuhkannya
     — dashboard saja memanggilnya berkali-kali, lalu membuka
     Budgeting kotor sesudah catat membayar semuanya lagi.

     Kunci kebenaran: versi data. bump() dipanggil di AWAL
     renderAll (ui-shell) — semua jalur perubahan data bermuara
     ke renderAll (refreshFromServer tambah/edit/hapus/rename
     kategori, ganti periode, sync offline, restore, harga
     pasar latar) — dan di applyLoadedInitialData (muat awal /
     ganti akun / snapshot offline). bump mengosongkan cache,
     jadi agregat dari data lama TIDAK PERNAH bisa tampil:
     mutasi in-place (push/replace transaksi) pun tertangkap
     karena render berikutnya selalu bump dulu sebelum panel
     mana pun menggambar. RenderAll tanpa perubahan data
     (ganti tema, sembunyi nominal) ikut bump = miss sekali,
     perilaku lama, bukan basi. Di antara dua renderAll, panel
     kotor yang dibuka (switchView) dan render langsung
     (toggle expand budget, tampilkan semua histori) memakai
     agregat ter-cache yang sama persis dengan panel aktif.

     Kunci per agregat memuat periode + payrollDay (+ tanggal
     untuk forecast/runway, dompet utama untuk runway) supaya
     ganti periode/dompet utama tanpa bump pun tidak basi.
     Nilai cache diperlakukan read-only oleh pemanggil.
     ============================================================ */
  let aggVersion = 0;
  const aggCache = new Map();
  let aggHits = 0;
  let aggMisses = 0;
  // Pagar lapis kedua (O(1)): stempel identitas + panjang array
  // DB. Ganti objek DB/array wholesale, push, atau hapus di luar
  // jalur renderAll tetap menginvalidasi cache. Edit in-place
  // sepanjang sama (replace/rename) tertangkap bump renderAll
  // di atas — semua jalur aplikasi bermuara ke sana.
  let aggStamp = null;
  function aggCurrentStamp() {
    const db = root.DB || {};
    const len = (a) => (Array.isArray(a) ? a.length : -1);
    return [db, db.transactions, db.wallets, db.budgets, db.transfers,
      db.recurring, db.assets, db.goals,
      len(db.transactions), len(db.wallets), len(db.budgets),
      len(db.transfers), len(db.recurring), len(db.assets), len(db.goals)];
  }
  function aggCheckStamp() {
    const stamp = aggCurrentStamp();
    if (aggStamp && stamp.every((v, i) => v === aggStamp[i])) return;
    aggStamp = stamp;
    aggVersion += 1;
    aggCache.clear();
  }
  function aggGet(key, compute) {
    aggCheckStamp();
    if (aggCache.has(key)) { aggHits += 1; return aggCache.get(key); }
    aggMisses += 1;
    const value = compute();
    aggCache.set(key, value);
    return value;
  }
  function aggBump() {
    aggVersion += 1;
    aggCache.clear();
    aggStamp = aggCurrentStamp();
  }
  const aggPeriodKey = (period) => String(period || root.DB.currentPeriod || '') + '|' + (Number(root.DB.payrollDay) || 1);
  const aggLib = () => (typeof FinanceAnalysis !== 'undefined' ? FinanceAnalysis : root.FinanceAnalysis);
  root.mkAgg = {
    get: aggGet,
    bump: aggBump,
    version: () => aggVersion,
    stats: () => ({ hits: aggHits, misses: aggMisses, size: aggCache.size, version: aggVersion }),
    // Flows satu pindai: saldo dompet + utang/piutang + arus periode.
    flows(period) {
      const p = /^\d{4}-\d{2}$/.test(String(period || root.DB.currentPeriod || ''))
        ? String(period || root.DB.currentPeriod) : '2000-01';
      return aggGet('flows|' + aggPeriodKey(p), () => root.FinanceAnalysisCore.aggregateWalletAndPeriodFlows(
        root.DB.transactions || [], root.DB.wallets || [], root.DB.transfers || [], p, root.DB.payrollDay || 1));
    },
    summary(period) {
      const p = String(period || root.DB.currentPeriod || '');
      return aggGet('summary|' + aggPeriodKey(p), () => aggLib().summarizePeriod(
        root.DB.budgets || [], root.DB.transactions || [], p, root.DB.payrollDay));
    },
    insights(period) {
      const p = String(period || root.DB.currentPeriod || '');
      return aggGet('insights|' + aggPeriodKey(p), () => aggLib().periodInsights(
        root.DB.budgets || [], root.DB.transactions || [], p, root.DB.payrollDay,
        (target) => root.mkAgg.summary(target)));
    },
    rollovers(period) {
      const p = String(period || root.DB.currentPeriod || '');
      return aggGet('rollovers|' + aggPeriodKey(p), () => aggLib().computeBudgetRollovers(
        root.DB.budgets || [], root.DB.transactions || [], p, root.DB.payrollDay));
    },
    forecast(period, todayStr) {
      const p = String(period || root.DB.currentPeriod || '');
      return aggGet('forecast|' + aggPeriodKey(p) + '|' + String(todayStr || ''), () => aggLib().computeCycleForecast(
        root.DB.transactions || [], root.DB.budgets || [], p, root.DB.payrollDay, todayStr,
        /^\d{4}-(0[1-9]|1[0-2])$/.test(p) ? root.mkAgg.summary(p) : undefined));
    },
    runway(todayStr) {
      const p = String(root.DB.currentPeriod || '');
      const key = 'runway|' + aggPeriodKey(p) + '|' + String(todayStr || '')
        + '|' + String(root.DB.primaryBankWalletId || '');
      return aggGet(key, () => aggLib().computeCashflowRunway(
        root.DB, p, root.DB.payrollDay, todayStr, root.mkAgg.flows(p)));
    },
    cashflowSeries(period, count) {
      const p = String(period || root.DB.currentPeriod || '');
      return aggGet('cfseries|' + aggPeriodKey(p) + '|' + count, () => aggLib().monthlyCashflowSeries(
        root.DB.transactions || [], p, root.DB.payrollDay, count));
    },
    budgetTrend(period, count) {
      const p = String(period || root.DB.currentPeriod || '');
      return aggGet('trend|' + aggPeriodKey(p) + '|' + count, () => aggLib().monthlyTrend(
        root.DB.budgets || [], root.DB.transactions || [], p, root.DB.payrollDay, count,
        (target) => root.mkAgg.summary(target)));
    },
    // Panaskan agregat panel kotor (terutama Budgeting) di waktu
    // idle sesudah catat, supaya buka tab berikutnya tinggal
    // menggambar DOM. Hanya mengisi cache — tidak menyentuh DOM,
    // tidak mengubah data. Versi dicek pemanggil sebelum jalan.
    // G7 performa: langkah yang sama dipecah supaya penjadwal di
    // ui-shell.js bisa memberi giliran ke main thread di antaranya
    // (HP lambat: satu long task 0,4-0,5 dtk). Urutan dan hasil sama
    // dengan prewarm() utuh; prewarm() tetap ada untuk pemanggil lama.
    prewarmSteps(todayStr) {
      const lib = aggLib();
      if (!lib || !root.isDataReady) return [];
      const p = String(root.DB.currentPeriod || '');
      const steps = [];
      if (root.FinanceAnalysisCore && root.FinanceAnalysisCore.aggregateWalletAndPeriodFlows) steps.push(() => root.mkAgg.flows(p));
      if (typeof lib.summarizePeriod === 'function') steps.push(() => root.mkAgg.summary(p));
      if (typeof lib.periodInsights === 'function') steps.push(() => root.mkAgg.insights(p));
      if (typeof lib.computeBudgetRollovers === 'function') steps.push(() => root.mkAgg.rollovers(p));
      if (typeof lib.computeCycleForecast === 'function' && todayStr) steps.push(() => root.mkAgg.forecast(p, todayStr));
      if (typeof lib.computeCashflowRunway === 'function' && todayStr) steps.push(() => root.mkAgg.runway(todayStr));
      return steps;
    },
    prewarm(todayStr) {
      if (!aggLib() || !root.isDataReady) return false;
      try {
        root.mkAgg.prewarmSteps(todayStr).forEach((step) => step());
      } catch (_) { return false; }
      return true;
    }
  };

  /* Helper sanitasi HTML & JS string di dalam atribut HTML (dipakai
     template yang dulu menulis handler inline dengan nilai dinamis).
     Gelombang 5.3 (Q10): implementasi kanonis tinggal di
     escapeHtml() (web/error-messages.js, dimuat pertama) — fungsi
     ini mendelegasikannya. Fallback lokal di bawah HANYA untuk
     pemuatan mandiri (tes vm lama yang memuat ui-state.js tanpa
     error-messages.js); jangan jadikan pola untuk modul lain. */
  function escapeHtmlJS(s) {
    if (typeof root.escapeHtml === 'function') return root.escapeHtml(s);
    if (s == null) return '';
    return String(s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  function escapeAttrJS(s) {
    if (s == null) return '';
    return String(s)
      .replace(/\\/g, '\\\\')
      .replace(/'/g, "\\'")
      .replace(/\r/g, '\\r')
      .replace(/\n/g, '\\n')
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /* ============================================================
     SANITIZER ALLOWLIST — Gelombang 2.4 (T11)
     ------------------------------------------------------------
     renderHtml() dulu hanya membuang <script>. Itu tidak cukup:
     event handler (onclick/onerror/...), <iframe srcdoc>, URL
     javascript:, dan vektor SVG (mis. <animate onbegin>) semuanya
     lolos. Sanitizer ini bekerja dengan allowlist, bukan blocklist:

     - TAG YANG DIIZINKAN (ALLOWED_TAGS): hanya tag presentasi/
       struktur yang tidak bisa mengeksekusi kode. Semua tag lain
       yang tidak dikenal di-unwrap: tagnya dibuang, anak teks/
       elemennya dipertahankan (jadi teks pengguna tetap tampil).
     - TAG YANG DIHAPUS BESERTA ISINYA (REMOVE_TAGS): script,
       iframe (termasuk srcdoc), object, embed, form, style, link,
       meta, base, title, noscript, template, svg beserta seluruh
       turunannya (animate, script di dalam svg, ...), dan kawan-
       kawan yang bisa memuat konten aktif/eksternal (frame,
       frameset, applet, audio, video, canvas, map, ...).
       Keputusan soal <svg>: TIDAK ADA satu pun call-site
       renderHtml yang memakai svg (satu-satunya svg di aplikasi,
       logo Google di web/supabase-auth-ui.js, dipasang lewat
       innerHTML langsung, bukan lewat renderHtml). Karena itu svg
       dihapus seluruhnya; bila suatu hari ada kebutuhan svg
       legit, tambahkan ke ALLOWED_TAGS beserta penghapusan
       on* dan <animate>/<script> di dalamnya.
     - ATRIBUT: semua atribut on* dibuang (pertahanan lapis kedua
       setelah allowlist). Hanya atribut dalam ALLOWED_ATTRS yang
       dipertahankan, plus atribut data-* dan aria-* (nilainya
       string polos, tidak dieksekusi). Atribut style="" BOLEH:
       aplikasi memakainya di mana-mana dan CSS inline tidak bisa
       mengeksekusi JS di browser modern; nilai style yang
       mengandung expression( atau javascript: tetap dibuang.
     - URL (href/src/cite/dll): hanya http:, https:, mailto:,
       tel:, URL relatif, URL diawali //, dan #fragment. Skema
       javascript:, vbscript:, file:, dan data: (kecuali
       data:image/* dan hanya untuk <img src>) membuat atributnya
       dibuang. URL dinormalisasi dulu (trim + buang karakter
       kontrol) agar "java\tscript:" atau " javascript:" tidak lolos.
     - Sanitizer ini sengaja hanya memakai API DOM minimal
       (childNodes, tagName, attributes, get/set/removeAttribute,
       remove, insertBefore) supaya bisa diuji di node --test
       dengan DOMParser stub — lihat tests/wave2-xss-csp.test.js.
     ============================================================ */
  const SANITIZER_ALLOWED_TAGS = new Set([
    'a', 'abbr', 'article', 'aside', 'b', 'blockquote', 'br', 'button',
    'caption', 'code', 'col', 'colgroup', 'dd', 'del', 'details', 'div',
    'dl', 'dt', 'em', 'figcaption', 'figure', 'footer', 'h1', 'h2', 'h3',
    'h4', 'h5', 'h6', 'header', 'hr', 'i', 'img', 'input', 'ins', 'kbd',
    'label', 'li', 'main', 'mark', 'nav', 'ol', 'option', 'optgroup', 'p',
    'pre', 'q', 's', 'section', 'select', 'small', 'span', 'strong', 'sub',
    'summary', 'sup', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'time',
    'tr', 'u', 'ul'
  ]);
  // Dihapus beserta seluruh subtree-nya (bukan di-unwrap).
  const SANITIZER_REMOVE_TAGS = new Set([
    'script', 'iframe', 'object', 'embed', 'form', 'style', 'link', 'meta',
    'base', 'title', 'noscript', 'template', 'svg', 'frameset', 'frame',
    'applet', 'audio', 'video', 'source', 'track', 'canvas', 'map', 'area',
    'math', 'xmp', 'listing', 'plaintext', 'slot', 'dialog'
  ]);
  // Atribut yang boleh dipertahankan (di luar data-* dan aria-*).
  const SANITIZER_GLOBAL_ATTRS = new Set([
    'class', 'id', 'style', 'title', 'role', 'tabindex', 'colspan',
    'rowspan', 'scope'
  ]);
  const SANITIZER_TAG_ATTRS = {
    a: new Set(['href', 'target', 'rel']),
    blockquote: new Set(['cite']),
    q: new Set(['cite']),
    img: new Set(['src', 'alt', 'width', 'height', 'loading']),
    input: new Set(['type', 'value', 'placeholder', 'disabled', 'checked',
      'readonly', 'name', 'min', 'max', 'step', 'maxlength']),
    select: new Set(['name', 'disabled', 'multiple', 'size']),
    option: new Set(['value', 'selected', 'disabled']),
    optgroup: new Set(['label', 'disabled']),
    button: new Set(['type', 'disabled', 'name', 'value']),
    td: new Set(['colspan', 'rowspan']),
    th: new Set(['colspan', 'rowspan', 'scope']),
    col: new Set(['span']),
    label: new Set(['for']),
    ol: new Set(['start', 'reversed']),
    li: new Set(['value']),
    time: new Set(['datetime']),
    details: new Set(['open'])
  };
  const SANITIZER_URL_ATTRS = new Set(['href', 'src', 'cite', 'action',
    'formaction', 'xlink:href', 'poster']);

  function sanitizeUrlValue(raw, allowDataImage) {
    const value = String(raw == null ? '' : raw).trim()
      .replace(/[\u0000-\u0020]+/g, '');
    if (!value) return '';
    const lower = value.toLowerCase();
    if (lower.startsWith('javascript:') || lower.startsWith('vbscript:') ||
      lower.startsWith('file:')) return '';
    if (lower.startsWith('data:')) {
      return (allowDataImage && /^data:image\//i.test(value)) ? value : '';
    }
    if (/^(https?:|mailto:|tel:|\/\/|#|\/|\?|\.)/.test(lower)) return value;
    if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return ''; // skema lain: tolak
    return value; // relatif tanpa skema
  }

  function sanitizeElementAttrs(el, tag) {
    const allowed = SANITIZER_TAG_ATTRS[tag] || null;
    const attrs = Array.from(el.attributes || []);
    for (const attr of attrs) {
      const name = String(attr.name || '').toLowerCase();
      const value = attr.value;
      if (name.startsWith('on')) { el.removeAttribute(attr.name); continue; }
      if (name.startsWith('data-') || name.startsWith('aria-')) continue;
      if (!SANITIZER_GLOBAL_ATTRS.has(name) &&
        !(allowed && allowed.has(name))) {
        el.removeAttribute(attr.name);
        continue;
      }
      if (SANITIZER_URL_ATTRS.has(name)) {
        const safe = sanitizeUrlValue(value, tag === 'img' && name === 'src');
        if (!safe) el.removeAttribute(attr.name);
        else if (safe !== value) el.setAttribute(attr.name, safe);
        continue;
      }
      if (name === 'style' &&
        /expression\s*\(|javascript\s*:/i.test(String(value || ''))) {
        el.removeAttribute(attr.name);
      }
    }
    // target="_blank" tanpa rel noopener = tab-nabbing; perbaiki diam-diam.
    if (tag === 'a' && el.getAttribute &&
      String(el.getAttribute('target') || '').toLowerCase() === '_blank') {
      const rel = String(el.getAttribute('rel') || '');
      if (!/\bnoopener\b/i.test(rel)) {
        el.setAttribute('rel', (rel ? rel + ' ' : '') + 'noopener');
      }
    }
  }

  function sanitizeNode(node) {
    if (!node || node.nodeType !== 1) return;
    const tag = String(node.tagName || '').toLowerCase();
    if (SANITIZER_REMOVE_TAGS.has(tag)) { node.remove(); return; }
    if (!SANITIZER_ALLOWED_TAGS.has(tag)) {
      // Tag tak dikenal: unwrap — pindahkan anak ke parent, buang tag.
      const parent = node.parentNode;
      if (!parent) { node.remove(); return; }
      const moved = Array.from(node.childNodes || []);
      for (const child of moved) parent.insertBefore(child, node);
      node.remove();
      for (const child of moved) sanitizeNode(child);
      return;
    }
    sanitizeElementAttrs(node, tag);
    const children = Array.from(node.childNodes || []);
    for (const child of children) {
      if (child.nodeType === 3) continue; // teks: aman apa adanya
      if (child.nodeType !== 1) { child.remove(); continue; } // komentar dll
      sanitizeNode(child);
    }
  }

  // Sanitasi in-place pada dokumen hasil DOMParser (dipakai renderHtml).
  function sanitizeDocument(doc) {
    if (!doc || !doc.body) return;
    const children = Array.from(doc.body.childNodes || []);
    for (const child of children) {
      if (child.nodeType === 3) continue;
      if (child.nodeType !== 1) { child.remove(); continue; }
      sanitizeNode(child);
    }
  }

  // Mengembalikan markup yang sudah disanitasi (string). Parameter
  // parserOverride hanya untuk pengujian node --test (DOMParser stub);
  // di browser, DOMParser global yang dipakai.
  function sanitizeHtml(markup, parserOverride) {
    const Parser = parserOverride ||
      (typeof DOMParser !== 'undefined' ? DOMParser : null);
    if (!Parser) return '';
    const doc = new Parser().parseFromString(
      String(markup == null ? '' : markup), 'text/html');
    sanitizeDocument(doc);
    return doc.body ? doc.body.innerHTML : '';
  }

  /* Merender markup ter-sanitasi tanpa assignment innerHTML langsung */
  function renderHtml(el, html) {
    if (!el) return;
    const markup = html == null ? '' : String(html);
    if (!markup) {
      el.textContent = '';
      return;
    }
    const tag = String(el.tagName || '').toUpperCase();
    const isTableSection = tag === 'TBODY' || tag === 'THEAD' || tag === 'TFOOT';
    const wrapped = isTableSection
      ? `<table><tbody>${markup}</tbody></table>`
      : tag === 'TABLE'
        ? `<table>${markup}</table>`
        : markup;
    const doc = new DOMParser().parseFromString(wrapped, 'text/html');
    sanitizeDocument(doc);
    const container = isTableSection
      ? doc.body.querySelector('tbody')
      : tag === 'TABLE'
        ? doc.body.querySelector('table')
        : doc.body;
    if (container) el.replaceChildren(...Array.from(container.childNodes));
  }

  /* Atribut data-action/data-args untuk delegated listener
     (web/ui-delegated-actions.js). Dipakai template JS yang dulu
     menulis handler inline dengan nilai dinamis: nilai mentah
     (bukan escapeAttrJS) yang dimasukkan — JSON.stringify +
     escapeHtmlJS yang menjaga keamanannya — supaya id
     ber-apostrof tidak rusak oleh escaping ganda. */
  function mkActionAttrs(action, args, on) {
    let out = 'data-action="' + escapeHtmlJS(action) + '"';
    if (args !== undefined) {
      out += ' data-args="' + escapeHtmlJS(JSON.stringify(args)) + '"';
    }
    if (on && on !== 'click') out += ' data-action-on="' + escapeHtmlJS(on) + '"';
    return out;
  }

  function renderSelectOptions(selectEl, items, defaultLabel, selectedValue) {
    if (!selectEl) return;
    const nodes = [];
    if (defaultLabel != null) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = String(defaultLabel);
      nodes.push(opt);
    }
    (items || []).forEach((item) => {
      const val = typeof item === 'object' && item !== null ? String(item.value ?? '') : String(item);
      const lbl = typeof item === 'object' && item !== null ? String(item.label ?? val) : String(item);
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = lbl;
      if (selectedValue !== undefined && val === String(selectedValue)) opt.selected = true;
      nodes.push(opt);
    });
    selectEl.replaceChildren(...nodes);
  }

  function formatNominalInputValue(raw) {
    if (raw == null || raw === '') return '';
    let intVal;
    if (typeof raw === 'number') {
      if (!Number.isFinite(raw) || raw < 0) return '';
      intVal = Math.round(raw);
    } else {
      const digits = String(raw).replace(/[^\d]/g, '');
      if (!digits) return '';
      intVal = Number(digits);
    }
    if (!Number.isFinite(intVal)) return '';
    return String(intVal).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  }

  const CALC_OP_PATTERN = /[+\-*×÷/]|(?<=\d)\s*[xX]\s*(?=\d)/;

  function evaluateNominalExpression(raw) {
    if (typeof raw === 'number') return Number.isFinite(raw) && raw >= 0 ? Math.round(raw) : NaN;
    let src = String(raw || '').trim().replace(/rp/gi, '').replace(/\s+/g, '');
    if (!src) return NaN;
    src = src.replace(/[×xX]/g, '*').replace(/÷/g, '/');
    src = src.replace(/\d{1,3}(?:\.\d{3})+(?![\d.,])/g, (m) => m.replace(/\./g, '')).replace(/,/g, '.');
    if (!/^\d+(?:\.\d+)?(?:[+\-*/]\d+(?:\.\d+)?)*$/.test(src)) return NaN;
    const nums = src.split(/[+\-*/]/).map(Number);
    const ops = src.match(/[+\-*/]/g) || [];
    if (nums.some((n) => !Number.isFinite(n))) return NaN;
    const vals = [nums[0]];
    const addOps = [];
    for (let i = 0; i < ops.length; i++) {
      const op = ops[i];
      const next = nums[i + 1];
      if (op === '*') vals[vals.length - 1] *= next;
      else if (op === '/') {
        if (next === 0) return NaN;
        vals[vals.length - 1] /= next;
      } else { addOps.push(op); vals.push(next); }
    }
    let total = vals[0];
    for (let i = 0; i < addOps.length; i++) total += addOps[i] === '+' ? vals[i + 1] : -vals[i + 1];
    return Number.isFinite(total) && total >= 0 ? Math.round(total) : NaN;
  }

  // Teks input nominal sadar mata uang: sen dipertahankan persis
  // (USD 12,34), mata uang tanpa desimal (IDR/JPY) bilangan bulat.
  // formatNominalInputValue lama membulatkan — jangan pakai untuk valas.
  function formatMoneyInputValue(amount, currency) {
    const core = root.FinanceAnalysisCore;
    const cur = core && typeof core.normalizeCurrency === 'function'
      ? core.normalizeCurrency(currency) : String(currency || 'IDR').toUpperCase();
    const decimals = core && typeof core.currencyDecimals === 'function' ? core.currencyDecimals(cur) : (cur === 'IDR' ? 0 : 2);
    const n = Number(amount) || 0;
    if (!decimals) return formatNominalInputValue(Math.round(n));
    const fixed = n.toFixed(decimals);
    const dot = fixed.indexOf('.');
    const intPart = dot < 0 ? fixed : fixed.slice(0, dot);
    const fracPart = dot < 0 ? '' : fixed.slice(dot + 1);
    return (formatNominalInputValue(intPart) || '0') + (fracPart ? ',' + fracPart : '');
  }

  function parseFormattedNominal(raw) {
    if (typeof raw === 'number') return Number.isFinite(raw) ? raw : NaN;
    const str = String(raw || '').trim();
    if (!str) return NaN;
    if (CALC_OP_PATTERN.test(str)) return evaluateNominalExpression(str);
    const cleaned = str.replace(/rp/gi, '').replace(/[\s.]/g, '').replace(',', '.');
    const n = cleaned ? Number(cleaned) : NaN;
    return Number.isFinite(n) ? n : NaN;
  }

  function updateCalcPreviewForInput(el) {
    if (typeof document === 'undefined' || !el || !el.id) return;
    const prev = document.getElementById(el.id + '_calc_preview');
    if (!prev) return;
    const hasOp = CALC_OP_PATTERN.test(String(el.value || ''));
    const val = hasOp ? evaluateNominalExpression(el.value) : NaN;
    prev.textContent = hasOp && Number.isFinite(val) ? '= ' + _origFormatRupiah(val) : '';
    prev.classList.toggle('hide', !(hasOp && Number.isFinite(val)));
  }

  function resolveCalcInput(el) {
    if (!el || !CALC_OP_PATTERN.test(String(el.value || ''))) return false;
    const res = evaluateNominalExpression(el.value);
    if (!Number.isFinite(res) || res < 0) return false;
    el.value = res > 0 ? formatNominalInputValue(res) : '';
    updateCalcPreviewForInput(el);
    return true;
  }

  function insertNominalCalcOp(op) {
    const el = document.getElementById('tr_nominal');
    if (!el) return;
    const cur = String(el.value || '').trim();
    if (!cur) { el.focus(); return; }
    el.value = /[+\-*×÷/xX]$/.test(cur) ? cur.slice(0, -1) + op : cur + op;
    updateCalcPreviewForInput(el);
    el.focus();
  }

  function applyNominalCalc() {
    const el = document.getElementById('tr_nominal');
    if (el) { resolveCalcInput(el); el.focus(); }
  }

  function bindNominalInputs(idsOrEls) {
    (idsOrEls || []).forEach((item) => {
      const el = typeof item === 'string' ? document.getElementById(item) : item;
      if (!el || el.dataset.fmtBound === '1') return;
      el.dataset.fmtBound = '1';
      el.addEventListener('input', () => {
        if (!CALC_OP_PATTERN.test(String(el.value || ''))) {
          const splitDecimal = el.dataset.splitDecimal === '1' || el.dataset.currencyDecimal === '1'
            || (el.id === 'tr_nominal' && document.getElementById('tr_split_cat_enable')?.checked);
          if (!splitDecimal) el.value = formatNominalInputValue(el.value);
          else if (/^[\d.]*(?:,[0-9]*)?$/.test(el.value)) {
            const comma = el.value.indexOf(',');
            el.value = comma < 0 ? formatNominalInputValue(el.value)
              : (formatNominalInputValue(el.value.slice(0, comma)) || '0') + el.value.slice(comma);
          }
        }
        updateCalcPreviewForInput(el);
      });
      el.addEventListener('blur', () => resolveCalcInput(el));
      el.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' && CALC_OP_PATTERN.test(String(el.value || '')) && resolveCalcInput(el)) ev.preventDefault();
      });
    });
  }

  // Audit lag 23 Des 2026: formatter Intl dibuat ulang per panggilan
  // (daftar 100 baris = ratusan konstruksi). Cache sekali pakai ulang.
  const _rupiahFmt = new Intl.NumberFormat('id-ID', {
    style: 'currency', currency: 'IDR', minimumFractionDigits: 0
  });
  const _origFormatRupiah = (a) => _rupiahFmt.format(a || 0);
  const _tanggalFmt = {};

  // U6: tanggal tampil lokal (15 Des), ISO tetap nilai tersembunyi.
  root.formatTanggalLokal = function (iso) {
    const s = String(iso || '').slice(0, 10); const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (!m) return s;
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    const loc = (typeof root.currentLang !== 'undefined' && root.currentLang === 'en') ? 'en-GB' : 'id-ID';
    if (!_tanggalFmt[loc]) _tanggalFmt[loc] = new Intl.DateTimeFormat(loc, { day: 'numeric', month: 'short' });
    return _tanggalFmt[loc].format(d);
  };
  const formatRupiah = (a) => {
    if (root.hideNominal) return 'Rp ••••••';
    return _origFormatRupiah(a);
  };

  // Gelombang 5: format per mata uang (sadar mode sembunyi).
  // Delegasi ke FinanceAnalysisCore.formatMoney bila termuat;
  // fallback lokal hanya untuk pemuatan mandiri (tes vm lama).
  function formatMoney(amount, code) {
    const cur = String(code || 'IDR').trim().toUpperCase() || 'IDR';
    if (cur === 'IDR') return formatRupiah(amount);
    if (root.hideNominal) return cur + ' ••••••';
    if (root.FinanceAnalysisCore && typeof root.FinanceAnalysisCore.formatMoney === 'function') {
      return root.FinanceAnalysisCore.formatMoney(amount, cur);
    }
    const n = Number(amount) || 0;
    return cur + ' ' + n.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function walletCurrencyOf(wallet) {
    if (root.FinanceAnalysisCore && typeof root.FinanceAnalysisCore.walletCurrency === 'function') {
      return root.FinanceAnalysisCore.walletCurrency(wallet);
    }
    return String((wallet && wallet.currency) || 'IDR').trim().toUpperCase() || 'IDR';
  }
  function txCurrencyOf(tx) {
    if (root.FinanceAnalysisCore && typeof root.FinanceAnalysisCore.txCurrency === 'function') {
      return root.FinanceAnalysisCore.txCurrency(tx, root.DB.wallets || []);
    }
    return String((tx && tx.currency) || 'IDR').trim().toUpperCase() || 'IDR';
  }
  function formatTxMoney(tx) { return formatMoney(tx && tx.nominal, txCurrencyOf(tx)); }

  function updateEyeIcon() {
    const title = root.hideNominal ? t('header.show_nominal') : t('header.hide_nominal');
    const iconCls = root.hideNominal ? 'ph ph-eye-slash' : 'ph ph-eye';
    [['toggleHideBtn', 'eyeIcon'], ['heroHideNominalBtn', 'heroEyeIcon']].forEach(([btnId, iconId]) => {
      const icon = document.getElementById(iconId);
      if (icon) icon.className = iconCls;
      const btn = document.getElementById(btnId);
      if (btn) {
        btn.title = title;
        btn.setAttribute('aria-label', title);
        btn.setAttribute('aria-pressed', String(Boolean(root.hideNominal)));
      }
    });
  }

  function toggleHideNominal() {
    root.hideNominal = !root.hideNominal;
    if (root.hideNominal) {
      // Budgeting yang sedang tersembunyi baru digambar saat dibuka lagi.
      document.querySelectorAll('[data-budget-preview]').forEach(box => box.remove());
      root.renderCashReview?.();
    }
    localStorage.setItem('hideNominal', root.hideNominal ? '1' : '0');
    updateEyeIcon();
    const targets = document.querySelectorAll('.mk-privacy-target');
    targets.forEach((el) => {
      el.style.transition = 'opacity 120ms ease';
      el.classList.add('mk-privacy-fade');
    });
    if (typeof renderAll === 'function' && root.isDataReady) renderAll();
    if (typeof root.requestAnimationFrame === 'function') {
      root.requestAnimationFrame(() => targets.forEach((el) => el.classList.remove('mk-privacy-fade')));
    } else {
      targets.forEach((el) => el.classList.remove('mk-privacy-fade'));
    }
  }

  const getSwalClass = () => document.documentElement.classList.contains('dark') ? 'dark-swal' : '';

  function showActionError(error) {
    console.error(error);
    // Gelombang 4: jangan tampilkan pesan mentah Supabase / internal
    // ke pengguna — toUserErrorMessage memetakan ke pesan ramah atau
    // pesan umum. Fallback generik bila helper belum termuat (mis. tes
    // yang hanya memuat file ini): jangan pernah crash di jalur error.
    const safeText = (typeof toUserErrorMessage === 'function')
      ? toUserErrorMessage(error)
      : ((typeof localStorage !== 'undefined' && localStorage.getItem('lang') === 'en')
        ? 'Something went wrong. Please try again.'
        : 'Terjadi kesalahan. Coba lagi.');
    Swal.fire({
      icon: 'error',
      title: t('alert.failed'),
      text: safeText,
      customClass: { popup: getSwalClass() }
    });
  }

  function updateDashboardTitleFn() {
    const dEl = document.getElementById('dashTitle');
    if (!dEl) return;
    const hasName = typeof root.sessionUser === 'string' && root.sessionUser.trim() && root.sessionUser !== 'User';
    if (hasName) {
      const base = typeof t === 'function' ? t('dash.subtitle') : 'Dashboard Keuangan';
      // Dua-nada Ramp (D-R1): subjudul ink + nama pengguna muted.
      // Tanpa nama: satu kata (dash.title), tanpa split — lihat bawah.
      if (typeof setTwoToneHeading === 'function') setTwoToneHeading(dEl, base, root.sessionUser);
      else dEl.textContent = `${base} ${root.sessionUser}`;
    } else {
      dEl.textContent = typeof t === 'function' ? t('dash.title') : 'Ringkasan Finansial';
    }
    // U21/U37: judul memakai truncate di layar sempit — simpan teks lengkap
    // di title agar nama pengguna yang panjang tetap bisa dibaca utuh.
    dEl.title = dEl.textContent;
  }

  function getPeriodRange(periodStr, payrollDay) {
    return FinanceAnalysis.getPeriodRange(periodStr, payrollDay);
  }

  function isInPeriod(tanggal, periodStr) {
    return FinanceAnalysis.isInPeriod(tanggal, periodStr, root.DB.payrollDay);
  }

  let savePeriodSeq = 0;
  async function saveCurrentPeriod(period) {
    const reqSeq = ++savePeriodSeq;
    const previousPeriod = root.DB.currentPeriod;
    const prevCalYear = typeof root.kalenderYear !== 'undefined' ? root.kalenderYear : null;
    const prevCalMonth = typeof root.kalenderMonth !== 'undefined' ? root.kalenderMonth : null;
    root.DB.currentPeriod = period;
    // Ganti periode = aksi eksplisit pengguna: stagger/fill render
    // berikutnya boleh beranimasi (gerbang tambal lemot langkah 2).
    if (root.mkMotion) root.mkMotion.armUserMotion();
    const periodMatch = /^(\d{4})-(\d{2})$/.exec(String(period || ''));
    if (periodMatch) {
      root.kalenderYear = Number(periodMatch[1]);
      root.kalenderMonth = Number(periodMatch[2]);
    }
    renderAll();
    try {
      await root.callServer('api_savePeriod', period);
    } catch (error) {
      if (reqSeq !== savePeriodSeq) return;
      root.DB.currentPeriod = previousPeriod;
      if (prevCalYear !== null) root.kalenderYear = prevCalYear;
      if (prevCalMonth !== null) root.kalenderMonth = prevCalMonth;
      if (root.fpMonth) root.fpMonth.setDate(previousPeriod, false);
      renderAll();
      showActionError(error);
    }
  }

  function shiftCurrentPeriod(offset) {
    const period = FinanceAnalysis.shiftPeriod(root.DB.currentPeriod, offset);
    if (root.fpMonth) root.fpMonth.setDate(period, false);
    saveCurrentPeriod(period);
  }

  function getPeriodLabel(periodStr, payrollDay) {
    const range = getPeriodRange(periodStr, payrollDay);
    const s = new Date(range.start + 'T00:00:00');
    const e = new Date(range.end + 'T00:00:00');
    return s.getDate() + ' ' + getMonthShort(s.getMonth()) + ' - ' +
      e.getDate() + ' ' + getMonthShort(e.getMonth()) + ' ' + e.getFullYear();
  }

  function defaultCallServer() {
    return Promise.reject(new Error(
      'Koneksi ke Supabase belum siap (supabase-api.js / supabase-js gagal dimuat). ' +
      'Muat ulang halaman (Ctrl+F5), cek koneksi/ad-blocker, lalu lihat F12 → Console.'
    ));
  }

  function mergeUpdatedTransactions(payload) {
    const has = (key) => Object.prototype.hasOwnProperty.call(payload, key);
    const bulkDeletes = Array.isArray(payload.deletedTransactionIds) ? payload.deletedTransactionIds : [];
    if (has('transactions') || payload.transaction || payload.addedTransactions ||
      payload.deletedTransactionId || bulkDeletes.length || payload.renamedTransactionCategory) {
      laporanState.dirty = true;
    }
    if (has('transactions')) root.DB.transactions = payload.transactions || [];
    if (payload.transaction) {
      const index = root.DB.transactions.findIndex((item) => item.id === payload.transaction.id);
      if (index === -1) root.DB.transactions.push(payload.transaction);
      else root.DB.transactions[index] = payload.transaction;
    }
    if (payload.addedTransactions) {
      payload.addedTransactions.forEach((transaction) => {
        const index = root.DB.transactions.findIndex((item) => item.id === transaction.id);
        if (index === -1) root.DB.transactions.push(transaction);
        else root.DB.transactions[index] = transaction;
      });
    }
    if (payload.deletedTransactionId || bulkDeletes.length) {
      const removedIds = new Set(bulkDeletes.map(String));
      if (payload.deletedTransactionId) removedIds.add(String(payload.deletedTransactionId));
      root.DB.transactions = root.DB.transactions.filter((item) => !removedIds.has(String(item.id)));
    }
    if (payload.renamedTransactionCategory) {
      const fromKey = String(payload.renamedTransactionCategory.from || '').trim().toLocaleLowerCase();
      root.DB.transactions.forEach((item) => {
        if (String(item.kategori || '').trim().toLocaleLowerCase() === fromKey &&
          (!payload.renamedTransactionCategory.tipe || item.tipe === payload.renamedTransactionCategory.tipe)) {
          item.kategori = payload.renamedTransactionCategory.to;
        }
      });
    }
  }

  async function refreshFromServer(payload) {
    if (payload) {
      const has = (key) => Object.prototype.hasOwnProperty.call(payload, key);
      mergeUpdatedTransactions(payload);
      if (has('categories')) root.DB.categories = payload.categories || { pemasukan: [], pengeluaran: [] };
      if (has('entities')) root.DB.entities = payload.entities || { UtangApp: [], UtangPerson: [], Piutang: [] };
      if (has('assets')) root.DB.assets = payload.assets || [];
      if (has('budgets')) root.DB.budgets = payload.budgets || [];
      if (has('snapshots')) root.DB.snapshots = payload.snapshots || [];
      if (payload.currentPeriod) root.DB.currentPeriod = payload.currentPeriod;
      if (payload.payrollDay) root.DB.payrollDay = payload.payrollDay;
      if (has('wallets')) root.DB.wallets = payload.wallets || [];
      if (has('currencyRates')) root.DB.currencyRates = payload.currencyRates || {};
      if (has('quickTemplates')) root.DB.quickTemplates = Array.isArray(payload.quickTemplates) ? payload.quickTemplates : [];
      if (has('categoryRules')) root.DB.categoryRules = Array.isArray(payload.categoryRules) ? payload.categoryRules : [];
      if (has('categoryIcons')) root.DB.categoryIcons = payload.categoryIcons && typeof payload.categoryIcons === 'object'
        ? payload.categoryIcons : { pengeluaran: {}, pemasukan: {} };
      if (has('goalGoldGrams')) root.DB.goalGoldGrams = payload.goalGoldGrams && typeof payload.goalGoldGrams === 'object'
        ? payload.goalGoldGrams : {};
      if (has('creditWalletMeta')) root.DB.creditWalletMeta = payload.creditWalletMeta && typeof payload.creditWalletMeta === 'object'
        ? payload.creditWalletMeta : {};
      if (has('shoppingPlans')) root.DB.shoppingPlans = payload.shoppingPlans || {};
      if (has('arisanGroups')) root.DB.arisanGroups = payload.arisanGroups && typeof payload.arisanGroups === 'object'
        ? payload.arisanGroups : {};
      if (has('subscriptionTracker')) root.DB.subscriptionTracker = payload.subscriptionTracker && typeof payload.subscriptionTracker === 'object'
        ? payload.subscriptionTracker : { confirmed: [], dismissed: [] };
      if (has('zakatSettings')) root.DB.zakatSettings = payload.zakatSettings && typeof payload.zakatSettings === 'object'
        ? payload.zakatSettings : null;
      if (has('reminderSettings')) root.DB.reminderSettings = payload.reminderSettings && typeof payload.reminderSettings === 'object'
        ? payload.reminderSettings : null;
      if (has('transfers')) root.DB.transfers = payload.transfers || [];
      if (has('goals')) root.DB.goals = payload.goals || [];
      if (payload.goal) {
        const index = root.DB.goals.findIndex((item) => item.id === payload.goal.id);
        if (index === -1) root.DB.goals.push(payload.goal);
        else root.DB.goals[index] = payload.goal;
      }
      if (payload.deletedGoalId) root.DB.goals = root.DB.goals.filter((goal) => goal.id !== payload.deletedGoalId);
      if (has('recurring')) root.DB.recurring = payload.recurring || [];
      if (has('receiptAttachments')) root.DB.receiptAttachments = payload.receiptAttachments || [];
      if (payload.receiptAttachment && payload.receiptAttachment.id) {
        const list = Array.isArray(root.DB.receiptAttachments) ? root.DB.receiptAttachments : [];
        const idx = list.findIndex((a) => String(a.id) === String(payload.receiptAttachment.id));
        if (idx === -1) list.push(payload.receiptAttachment);
        else list[idx] = payload.receiptAttachment;
        root.DB.receiptAttachments = list;
      }
      if (payload.deletedReceiptAttachmentId) {
        root.DB.receiptAttachments = (root.DB.receiptAttachments || [])
          .filter((a) => String(a.id) !== String(payload.deletedReceiptAttachmentId));
      }
      if (payload.deletedTransactionId || (Array.isArray(payload.deletedTransactionIds) && payload.deletedTransactionIds.length)) {
        const gone = new Set((payload.deletedTransactionIds || []).map(String));
        if (payload.deletedTransactionId) gone.add(String(payload.deletedTransactionId));
        root.DB.receiptAttachments = (root.DB.receiptAttachments || [])
          .filter((a) => !gone.has(String(a.transactionId)));
      }
      if (has('assetHistory')) root.DB.assetHistory = payload.assetHistory || [];
      if (has('goalHistory')) root.DB.goalHistory = payload.goalHistory || [];
    }
    if (typeof updateDashboardTitle === 'function') updateDashboardTitle();
    // Langkah 8: transisi dompet/transaksi/aktivasi pertama
    // terdeteksi dari potret DB (semua jalur catat tercakup).
    try { if (root.mkActivation) root.mkActivation.observeActivationData(root.DB); } catch (e) { /* abaikan */ }
    renderAll();
    if (typeof root.saveOfflineSnapshot === 'function' && root.isDataReady) root.saveOfflineSnapshot(root.DB);
  }

  Object.assign(root, {
    escapeHtmlJS,
    escapeAttrJS,
    renderHtml,
    sanitizeHtml,
    sanitizeDocument,
    mkActionAttrs,
    renderSelectOptions,
    formatNominalInputValue,
    formatMoneyInputValue,
    parseFormattedNominal,
    evaluateNominalExpression,
    insertNominalCalcOp,
    applyNominalCalc,
    bindNominalInputs,
    _origFormatRupiah,
    formatRupiah,
    formatMoney,
    walletCurrencyOf,
    txCurrencyOf,
    formatTxMoney,
    toggleHideNominal,
    updateEyeIcon,
    getSwalClass,
    showActionError,
    updateDashboardTitle: updateDashboardTitleFn,
    getPeriodRange,
    isInPeriod,
    saveCurrentPeriod,
    shiftCurrentPeriod,
    getPeriodLabel,
    callServer: defaultCallServer,
    refreshFromServer
  });
})(typeof window !== 'undefined' ? window : globalThis);
