// @depends-on: ui-state.js
/* global document */
/*
 * Audit + rombak 7 Des 2026 — sistem motion MyKeuGuech (GSAP 3.13,
 * vendor lokal ter-pin hash, lihat scripts/fetch-vendors.mjs).
 *
 * Prinsip (motion-design: archetype Premium/Corporate; frontend-design:
 * motion menjawab aksi pengguna, satu momen terorkestrasi per layar):
 * - Semua GSAP lewat modul ini. Tidak ada gsap.* tersebar di modul view.
 * - Hanya transform + opacity (gsap-performance). Tidak ada bounce/
 *   elastic untuk uang: easing keluar cepat, berhenti tegas.
 * - prefers-reduced-motion = state akhir langsung, tanpa gerak.
 * - GSAP tidak termuat (offline aneh / vendor gagal) = state akhir
 *   langsung. Animasi TIDAK PERNAH menjadi syarat state benar:
 *   tidak ada onComplete yang menentukan state aplikasi.
 * - Setiap animasi bisa diinterupsi (overwrite: 'auto').
 * Durasi selaras token CSS --mk-motion-* di src/styles.html.
 */
(function (root) {
  'use strict';

  var DUR = { fast: 0.14, base: 0.22, view: 0.32, count: 0.7 };
  var EASE_OUT = 'power3.out';
  var EASE_IN_OUT = 'power2.inOut';

  function reducedMotion() {
    return typeof root.matchMedia === 'function'
      && root.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function gsapReady() {
    return typeof root.gsap !== 'undefined' && root.gsap
      && typeof root.gsap.to === 'function' && !reducedMotion();
  }

  // ---- Helper murni (dites di tests/audit-rombak-motion.test.js) ----

  function clamp01(n) {
    var v = Number(n);
    if (!isFinite(v)) return 0;
    return Math.min(1, Math.max(0, v));
  }

  // Posisi hari ini di dalam siklus gajian [start, end] (ISO yyyy-mm-dd,
  // inklusif dua ujung). Mengembalikan null bila tanggal tidak valid.
  // day/total 1-based; fraction 0..1 untuk lebar pita siklus.
  function cycleProgress(startIso, endIso, todayIso) {
    var parse = function (s) {
      var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || '').slice(0, 10));
      if (!m) return null;
      return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    };
    var start = parse(startIso);
    var end = parse(endIso);
    var today = parse(todayIso);
    if (start === null || end === null || today === null || end < start) return null;
    var total = Math.round((end - start) / 86400000) + 1;
    var elapsed = Math.round((today - start) / 86400000) + 1;
    var day = Math.min(total, Math.max(1, elapsed));
    return {
      day: day,
      total: total,
      remaining: total - day,
      fraction: total <= 1 ? 1 : clamp01((day - 1) / (total - 1)),
      state: elapsed < 1 ? 'before' : (elapsed > total ? 'after' : 'current')
    };
  }

  // Count-up hanya bila nilai benar-benar berubah, tidak disembunyikan,
  // dan bentuk penuhnya muat (bentuk singkat tidak dihitung naik —
  // angka "Rp999,9M" yang berputar tidak terbaca).
  function shouldCountMoney(from, to, opts) {
    var o = opts || {};
    if (o.hidden) return false;
    if (!isFinite(Number(from)) || !isFinite(Number(to))) return false;
    if (Number(from) === Number(to)) return false;
    if (o.fullTextLength && o.fullTextLength > 14 && !o.expanded) return false;
    return true;
  }

  // ---- Animasi ----

  // Masuk view: anak langsung view (zona/kartu) naik halus berurutan,
  // maks 8 elemen pertama. Menggantikan kesan "lompat" toggle .hide
  // tanpa menumpuk animasi CSS mk-theme-enter pada elemen yang sama
  // (CSS itu menganimasikan section-nya, GSAP anak-anaknya).
  function enterView(section) {
    if (!section || !gsapReady()) return false;
    var items = Array.prototype.slice.call(section.children || [], 0, 8)
      .filter(function (el) { return el && el.nodeType === 1 && !el.classList.contains('hide'); });
    if (!items.length) return false;
    root.gsap.fromTo(items,
      { y: 10, autoAlpha: 0 },
      {
        y: 0, autoAlpha: 1, duration: DUR.view, ease: EASE_OUT,
        stagger: 0.035, overwrite: 'auto', clearProps: 'transform,opacity,visibility'
      });
    return true;
  }

  // Daftar (histori/transaksi terakhir): stagger maks 8 baris pertama.
  function staggerIn(container, selector) {
    if (!container || !gsapReady()) return false;
    var items = Array.prototype.slice.call(
      container.querySelectorAll(selector || ':scope > *'), 0, 8);
    if (!items.length) return false;
    root.gsap.fromTo(items,
      { y: 6, autoAlpha: 0 },
      {
        y: 0, autoAlpha: 1, duration: 0.28, ease: EASE_OUT,
        stagger: 0.03, overwrite: 'auto', clearProps: 'transform,opacity,visibility'
      });
    return true;
  }

  // Angka uang bergerak dari nilai lama ke nilai baru. format(v)
  // mengembalikan teks final untuk nilai v. Mengembalikan false bila
  // tidak dianimasikan — pemanggil wajib memasang teks final sendiri.
  function countMoney(el, from, to, format) {
    if (!el || typeof format !== 'function' || !gsapReady()) return false;
    var state = { v: Number(from) };
    root.gsap.to(state, {
      v: Number(to),
      duration: DUR.count,
      ease: EASE_OUT,
      overwrite: 'auto',
      onUpdate: function () { el.innerText = format(state.v); },
      onComplete: function () { el.innerText = format(Number(to)); }
    });
    return true;
  }

  // Pita siklus gajian: garis menggambar dirinya (scaleX, transform
  // saja). State akhir selalu dipasang walau tanpa animasi.
  function cycleRibbon(fillEl, fraction) {
    if (!fillEl) return false;
    var f = clamp01(fraction);
    if (!gsapReady()) {
      fillEl.style.transform = 'scaleX(' + f + ')';
      return false;
    }
    root.gsap.fromTo(fillEl,
      { scaleX: 0 },
      { scaleX: f, duration: 0.6, ease: EASE_OUT, overwrite: 'auto', transformOrigin: 'left center' });
    return true;
  }

  // Umpan balik sukses kecil (FAB, tombol simpan, ikon nav aktif).
  function pop(el) {
    if (!el || !gsapReady()) return false;
    root.gsap.fromTo(el,
      { scale: 0.92 },
      { scale: 1, duration: 0.22, ease: EASE_OUT, overwrite: 'auto', clearProps: 'transform' });
    return true;
  }

  // FAB + berputar 45° saat sheet Catat Kilat terbuka (jadi ×).
  function fabSpin(iconEl, open) {
    if (!iconEl) return false;
    if (!gsapReady()) {
      iconEl.style.transform = open ? 'rotate(45deg)' : '';
      return false;
    }
    root.gsap.to(iconEl, {
      rotation: open ? 45 : 0, duration: DUR.base, ease: EASE_IN_OUT, overwrite: 'auto'
    });
    return true;
  }

  // Goyang halus field yang gagal validasi (2×4px). Reduced-motion: diam.
  function shake(el) {
    if (!el || !gsapReady()) return false;
    root.gsap.fromTo(el,
      { x: 0 },
      {
        keyframes: [{ x: -4 }, { x: 4 }, { x: -3 }, { x: 0 }],
        duration: 0.24, ease: 'power1.inOut', overwrite: 'auto', clearProps: 'transform'
      });
    return true;
  }

  root.mkMotion = {
    reducedMotion: reducedMotion,
    enterView: enterView,
    staggerIn: staggerIn,
    countMoney: countMoney,
    cycleRibbon: cycleRibbon,
    pop: pop,
    fabSpin: fabSpin,
    shake: shake
  };
  // Helper murni diekspos untuk tes (pola __mkPro di modul lain).
  root.__mkMotionPure = {
    clamp01: clamp01,
    cycleProgress: cycleProgress,
    shouldCountMoney: shouldCountMoney,
    DUR: DUR
  };
})(typeof window !== 'undefined' ? window : globalThis);
