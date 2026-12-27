// @depends-on: ui-state.js
/* global document */
/*
 * Sistem motion MyKeuGuech — WAAPI (el.animate) + rAF, tanpa library.
 *
 * Sejarah: audit+rombak 7 Des 2026 memakai GSAP 3.13; diagnosis lemot
 * 10 Des 2026 membuktikan fromTo GSAP 12 elemen pola enterView/
 * staggerIn (x/y/scale/autoAlpha + stagger + overwrite auto) makan
 * 511 ms sinkron CPU throttle 4x, sedangkan WAAPI transform yang sama
 * 11 ms dan renderDashboard @5.000 tx 3.245 ms dengan motion vs
 * 294 ms tanpa (85% CPU di gsap.min.js). Maka seluruh animasi modul
 * ini pindah ke WAAPI/rAF dengan durasi, arah, dan stagger yang sama;
 * scale di jalur masuk/stagger dibuang. GSAP tidak lagi dimuat sama
 * sekali (vendor + jangkar script dicabut) — tidak ada pemakai lain.
 *
 * Prinsip (motion-design: archetype Premium/Corporate; frontend-design:
 * motion menjawab aksi pengguna, satu momen terorkestrasi per layar):
 * - Semua animasi lewat modul ini. Tidak ada el.animate tersebar di
 *   modul view.
 * - Hanya transform + opacity. Tidak ada bounce/elastic untuk uang:
 *   easing keluar cepat, berhenti tegas (power3.out lama =
 *   cubic-bezier(0.22,1,0.36,1), token CSS yang sama di styles.html;
 *   countMoney memakai rumus persisnya 1-(1-p)^4 di rAF).
 * - prefers-reduced-motion = state akhir langsung, tanpa gerak.
 * - WAAPI/rAF tidak tersedia = state akhir langsung. Animasi TIDAK
 *   PERNAH menjadi syarat state benar: tidak ada onfinish yang
 *   menentukan state aplikasi (exitItem: done() tetap dipanggil bila
 *   animasi dibatalkan/tidak jalan).
 * - Setiap animasi bisa diinterupsi: animasi mk-motion sebelumnya pada
 *   elemen yang sama dibatalkan sebelum yang baru dipasang (pengganti
 *   overwrite auto yang mahal; hanya menyentuh animasi kita sendiri,
 *   bukan animasi CSS tema/bar).
 * Durasi selaras token CSS --mk-motion-* di src/styles.html.
 */
(function (root) {
  'use strict';

  var DUR = { fast: 0.14, base: 0.22, view: 0.38, count: 0.8 };
  var EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)'; // ~power3.out
  var EASE_IN = 'cubic-bezier(0.55, 0, 1, 0.45)'; // ~power2.in
  var EASE_IN_OUT = 'cubic-bezier(0.65, 0, 0.35, 1)'; // ~power2.inOut

  function reducedMotion() {
    return typeof root.matchMedia === 'function'
      && root.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function motionReady() {
    return !reducedMotion();
  }

  // Gerbang aksi pengguna (tambal lemot langkah 2): staggerIn dan
  // fillBars hanya jalan dalam jendela singkat sesudah aksi eksplisit
  // pengguna — pindah tab (switchView), buka Catat Kilat, ganti
  // periode, expand budget, tampil-semua histori. renderAll latar
  // (sync, perubahan data, timer, sesudah catat transaksi) TIDAK
  // meng-arm, jadi daftar/bar tidak berkedip animasi ulang penuh tiap
  // data berubah; state akhir CSS (--mk-fill) tetap benar tanpa
  // animasi. enterView tidak digerbangi: pemanggil satu-satunya
  // switchView. countMoney/cycleRibbon/pop/shake/fabSpin/exitItem/
  // highlight tidak digerbangi: satu elemen, murah, dan count hanya
  // jalan bila nilai benar-benar berubah (shouldCountMoney).
  var userMotionUntil = 0;
  function armUserMotion(ms) {
    userMotionUntil = ms === 0 ? 0 : Date.now() + (Number(ms) > 0 ? Number(ms) : 1500);
    return true;
  }
  function userMotionArmed() {
    return Date.now() <= userMotionUntil;
  }

  // Gambar panel tersembunyi saat idle (prewarm tambal lag 6b)
  // tidak boleh membakar animasi di balik layar: stagger/fill/
  // count/cycleRibbon diam selama fn jalan, state akhir tetap
  // terpasang pemanggil, dan jendela arm pengguna tidak diubah —
  // animasi masuk saat tab dibuka tetap jalan dari switchView.
  var motionSuppressed = 0;
  function withoutMotion(fn) {
    motionSuppressed += 1;
    try { return fn(); } finally { motionSuppressed -= 1; }
  }

  // Pasang satu animasi WAAPI berlabel mk-motion; batalkan animasi
  // mk-motion lama pada elemen yang sama supaya tidak menumpuk.
  // Mengembalikan Animation atau null (reduced-motion / tanpa WAAPI /
  // animate melempar) — pemanggil memasang state akhir sendiri.
  // Animasi mk-motion terakhir per elemen dicatat sendiri. Dulu
  // el.getAnimations() dipanggil per elemen; panggilan itu memaksa
  // hitung gaya seluruh view yang baru tampil dan menjadi biaya
  // terbesar pindah tab (profil CPU 6x 27 Des 2026: 474 ms / 9 kali).
  var lastMotion = typeof WeakMap === 'function' ? new WeakMap() : null;
  function waapi(el, keyframes, options) {
    if (!el || typeof el.animate !== 'function' || !motionReady()) return null;
    try {
      var prev = lastMotion ? lastMotion.get(el) : null;
      if (prev && typeof prev.cancel === 'function') prev.cancel();
      var anim = el.animate(keyframes, options);
      if (anim) anim.id = 'mk-motion';
      if (anim && lastMotion) lastMotion.set(el, anim);
      return anim || null;
    } catch (_) {
      return null;
    }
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

  // Arah transisi antar-view: 1 = maju (view tujuan sesudah view asal
  // di urutan nav), -1 = mundur, 0 = sama/tidak dikenal.
  function viewDirection(fromId, toId, order) {
    var list = Array.isArray(order) ? order : [];
    var a = list.indexOf(fromId);
    var b = list.indexOf(toId);
    if (a === -1 || b === -1 || a === b) return 0;
    return b > a ? 1 : -1;
  }

  // Fraksi isi bar (budget/target) dari persen, aman dari NaN/>100.
  function barFraction(pct) {
    var v = Number(pct);
    if (!isFinite(v)) return 0;
    return clamp01(v / 100);
  }

  // ---- Animasi ----

  // Masuk view: SATU lapisan (section) bergeser searah navigasi +
  // memudar, lewat animasi CSS mk-theme-enter yang sudah melekat pada
  // .view-section (durasi/easing per tema). enterView hanya memasang
  // arah geser (--mk-enter-shift) sebelum frame pertama.
  // Lag pindah tab APK 27 Des 2026: dulu stagger WAAPI 12 anak. Anak di
  // bawah layar memakai content-visibility: auto (tidak dirender), dan
  // menganimasikannya memaksa semuanya dirender + masing-masing jadi
  // lapisan GPU. Terukur CPU 6x seed 5.000, 12x ganti tab cepat: frame
  // macet 971-1.419 ms -> 552-579 ms, frame >100 ms 9-14 -> 4-6, frame
  // terburuk 349-366 -> 150 ms. Stagger 3 anak teratas masih 846-946 ms.
  // Lapisan kedua: hanya anak PERTAMA (judul/kepala halaman, elemen
  // ringan di puncak layar) menyusul 70 ms kemudian supaya masuk tab
  // terasa berlapis. Kartu berat (hero blur, grafik) tidak disentuh.
  var ENTER_SHIFT_PX = 24;
  function enterView(section, direction) {
    if (!section || !motionReady() || !section.style || typeof section.style.setProperty !== 'function') return false;
    var dir = direction === 1 || direction === -1 ? direction : 0;
    section.style.setProperty('--mk-enter-shift', (dir * ENTER_SHIFT_PX) + 'px');
    var head = null;
    var kids = section.children || [];
    for (var i = 0; i < kids.length; i++) {
      if (kids[i] && kids[i].nodeType === 1 && !(kids[i].classList && kids[i].classList.contains('hide'))) { head = kids[i]; break; }
    }
    if (head) {
      waapi(head, [
        { transform: 'translateY(10px)', opacity: 0 },
        { transform: 'translateY(0px)', opacity: 1 }
      ], { duration: 280, delay: 70, easing: EASE_OUT, fill: 'backwards' });
    }
    return true;
  }
  // Daftar (histori/transaksi terakhir): stagger maks 12 baris pertama.
  function staggerIn(container, selector) {
    if (!container || !motionReady() || motionSuppressed || !userMotionArmed() || !container.querySelectorAll) return false;
    var items = Array.prototype.slice.call(
      container.querySelectorAll(selector || ':scope > *'), 0, 12);
    if (!items.length) return false;
    var started = false;
    items.forEach(function (el, i) {
      var anim = waapi(el, [
        { transform: 'translate(10px, 8px)', opacity: 0 },
        { transform: 'translate(0px, 0px)', opacity: 1 }
      ], {
        duration: 240, delay: i * 20,
        easing: EASE_OUT, fill: 'backwards'
      });
      if (anim) started = true;
    });
    return started;
  }

  // Angka uang bergerak dari nilai lama ke nilai baru via rAF ringan
  // (satu callback per frame, easing power3.out persis). format(v)
  // mengembalikan teks final untuk nilai v. Mengembalikan false bila
  // tidak dianimasikan — pemanggil wajib memasang teks final sendiri.
  // Panggilan baru pada elemen yang sama membatalkan putaran lama.
  function countMoney(el, from, to, format) {
    if (!el || typeof format !== 'function' || !motionReady() || motionSuppressed
      || typeof root.requestAnimationFrame !== 'function') return false;
    var start = Number(from);
    var end = Number(to);
    if (!isFinite(start) || !isFinite(end)) return false;
    var token = (el.__mkCountToken || 0) + 1;
    el.__mkCountToken = token;
    var t0 = null;
    var step = function (now) {
      if (el.__mkCountToken !== token) return; // digantikan putaran baru
      if (t0 === null) t0 = now;
      var p = Math.min(1, (now - t0) / (DUR.count * 1000));
      var eased = 1 - Math.pow(1 - p, 4); // power3.out
      el.innerText = format(p >= 1 ? end : start + (end - start) * eased);
      if (p < 1) root.requestAnimationFrame(step);
    };
    root.requestAnimationFrame(step);
    return true;
  }

  // Pita siklus gajian: garis menggambar dirinya (scaleX, transform
  // saja). State akhir selalu dipasang walau tanpa animasi.
  function cycleRibbon(fillEl, fraction) {
    if (!fillEl) return false;
    var f = clamp01(fraction);
    fillEl.style.transform = 'scaleX(' + f + ')';
    return !motionSuppressed && !!waapi(fillEl, [
      { transform: 'scaleX(0)' },
      { transform: 'scaleX(' + f + ')' }
    ], { duration: 600, easing: EASE_OUT, fill: 'backwards' });
  }

  // Umpan balik sukses kecil (FAB, tombol simpan, ikon nav aktif).
  function pop(el) {
    if (!el) return false;
    return !!waapi(el, [
      { transform: 'scale(0.92)' },
      { transform: 'scale(1)' }
    ], { duration: 220, easing: EASE_OUT });
  }

  // FAB + berputar 45° saat sheet Catat Kilat terbuka (jadi ×).
  // State akhir dipasang inline dulu; WAAPI hanya menghaluskan.
  function fabSpin(iconEl, open) {
    if (!iconEl) return false;
    iconEl.style.transform = open ? 'rotate(45deg)' : '';
    return !!waapi(iconEl, [
      { transform: open ? 'rotate(0deg)' : 'rotate(45deg)' },
      { transform: open ? 'rotate(45deg)' : 'rotate(0deg)' }
    ], { duration: DUR.base * 1000, easing: EASE_IN_OUT });
  }

  // Goyang halus field yang gagal validasi (2×4px). Reduced-motion: diam.
  function shake(el) {
    if (!el) return false;
    return !!waapi(el, [
      { transform: 'translateX(0px)' },
      { transform: 'translateX(-4px)' },
      { transform: 'translateX(4px)' },
      { transform: 'translateX(-3px)' },
      { transform: 'translateX(0px)' }
    ], { duration: 240, easing: EASE_IN_OUT });
  }

  // Bar budget/target (.mk-fill-bar[data-fraction]) terisi dari nol
  // via scaleX. Tanpa WAAPI/reduced-motion: CSS --mk-fill sudah state
  // akhir, jadi tidak ada yang perlu dilakukan.
  function fillBars(container) {
    if (!container || !motionReady() || motionSuppressed || !userMotionArmed() || !container.querySelectorAll) return false;
    var bars = Array.prototype.slice.call(container.querySelectorAll('.mk-fill-bar'), 0, 24);
    if (!bars.length) return false;
    var started = false;
    bars.forEach(function (bar, i) {
      var f = clamp01(parseFloat(bar.getAttribute('data-fraction')));
      var anim = waapi(bar, [
        { transform: 'scaleX(0)' },
        { transform: 'scaleX(' + f + ')' }
      ], {
        duration: 400, delay: Math.min(i, 8) * 25,
        easing: EASE_OUT, fill: 'backwards'
      });
      if (anim) started = true;
    });
    return started;
  }

  // Sorot item yang baru tersimpan: pop + cincin memudar (CSS
  // .mk-just-saved). Murni visual, tidak menyentuh state.
  function highlight(el) {
    if (!el || !el.classList) return false;
    el.classList.add('mk-just-saved');
    pop(el);
    if (typeof setTimeout === 'function') {
      setTimeout(function () { el.classList.remove('mk-just-saved'); }, 1400);
    }
    return true;
  }

  // Item dihapus: bergeser + memudar (transform/opacity saja), lalu
  // celahnya menutup dengan FLIP: elemen disembunyikan (satu kali
  // tata letak), saudara di bawahnya langsung naik lalu digeser balik
  // translateY(+celah) -> 0. Dulu height/margin/padding dianimasikan =
  // hitung tata letak tiap frame (lag APK, Gelombang 1 v3.27). Data
  // sudah ditentukan pemanggil; animasi tidak menentukan state.
  // Tanpa WAAPI/reduced-motion atau dibatalkan di tengah: done() tetap
  // tepat sekali.
  var EXIT_FLIP_MAX = 8;
  function exitItem(el, done) {
    var finish = typeof done === 'function' ? done : function () {};
    var called = false;
    var once = function () { if (!called) { called = true; finish(); } };
    // Ukur SEBELUM animasi (tata letak masih bersih dari klik).
    var h = el && typeof el.offsetHeight === 'number' ? el.offsetHeight : 0;
    var cs = h > 0 && typeof root.getComputedStyle === 'function' ? root.getComputedStyle(el) : null;
    var gap = cs ? h + (parseFloat(cs.marginTop) || 0) + (parseFloat(cs.marginBottom) || 0) : 0;
    var anim = waapi(el, [
      { transform: 'translateX(0px) scale(1)', opacity: 1 },
      { transform: 'translateX(-16px) scale(0.97)', opacity: 0 }
    ], { duration: 200, easing: EASE_OUT, fill: 'forwards' });
    if (!anim) { once(); return false; }
    anim.oncancel = once;
    anim.onfinish = function () {
      if (called) return;
      var sibs = [];
      for (var n = el.nextElementSibling; n && sibs.length < EXIT_FLIP_MAX; n = n.nextElementSibling) sibs.push(n);
      if (!gap || !sibs.length || !el.style) { once(); return; }
      el.style.display = 'none';
      var pending = 0;
      var settle = function () { pending -= 1; if (pending <= 0) once(); };
      sibs.forEach(function (sib) {
        var a = waapi(sib, [
          { transform: 'translateY(' + gap + 'px)' },
          { transform: 'translateY(0px)' }
        ], { duration: 240, easing: EASE_OUT });
        if (a) { pending += 1; a.onfinish = settle; a.oncancel = settle; }
      });
      if (!pending) once();
    };
    return true;
  }

  // Laci aksi baris transaksi (tombol ⋯): tombol muncul berurutan,
  // turun sedikit + membesar dari 0.9. Hanya transform/opacity.
  function revealTray(tray) {
    if (!tray || !motionReady() || !tray.children) return false;
    var items = Array.prototype.slice.call(tray.children, 0, 6);
    var started = false;
    items.forEach(function (el, i) {
      var anim = waapi(el, [
        { transform: 'translateY(-6px) scale(0.9)', opacity: 0 },
        { transform: 'translateY(0px) scale(1)', opacity: 1 }
      ], { duration: 200, delay: i * 35, easing: EASE_OUT, fill: 'backwards' });
      if (anim) started = true;
    });
    return started;
  }

  // Pindah panel tab (Budgeting): isi panel bergeser searah tab yang
  // dipilih (kanan = maju), maks 6 blok pertama, stagger 24 ms.
  function enterPanel(panel, direction) {
    if (!panel || !motionReady()) return false;
    var dir = direction === -1 ? -1 : 1;
    var items = Array.prototype.slice.call(panel.children || [], 0, 6)
      .filter(function (el) { return el && el.nodeType === 1 && !el.classList.contains('hide'); });
    var started = false;
    items.forEach(function (el, i) {
      var anim = waapi(el, [
        { transform: 'translateX(' + (dir * 28) + 'px)', opacity: 0 },
        { transform: 'translateX(0px)', opacity: 1 }
      ], { duration: 280, delay: i * 24, easing: EASE_OUT, fill: 'backwards' });
      if (anim) started = true;
    });
    return started;
  }

  // Momen "transaksi tersimpan" (satu-satunya momen fokus aplikasi):
  // nominal kekayaan bersih berdenyut sekali dan baris baru di
  // Transaksi Terakhir tersorot. Dipanggil SESUDAH dialog sukses
  // tertutup — dulu sorotan berjalan di bawah dialog dan tak terlihat.
  function savedMoment(row, heroEl) {
    var did = false;
    if (row) did = highlight(row) || did;
    if (heroEl && waapi(heroEl, [
      { transform: 'scale(1)' },
      { transform: 'scale(1.045)', offset: 0.35 },
      { transform: 'scale(1)' }
    ], { duration: 520, easing: EASE_OUT })) did = true;
    return did;
  }

  // Tambal lag putaran 2 langkah 1: animasi infinite tema (flicker CRT
  // Pixel selebar layar, kursor/LED berkedip, shimmer) berhenti selama
  // scroll dan selama halaman tersembunyi — CSS di src/styles.html
  // mem-pause-nya lewat class .mk-scrolling/.mk-page-hidden di <html>.
  // Listener passive + capture supaya scroll daftar dalam (histori)
  // ikut terhitung tanpa menahan scroll; debounce 150 ms sesudah event
  // terakhir class dilepas dan animasi lanjut. Handler sengaja sekecil
  // mungkin: ini jalur terpanas di WebView HP.
  var scrollPauseTimer = 0;
  function markScrolling() {
    var el = root.document && root.document.documentElement;
    if (!el || !el.classList) return;
    el.classList.add('mk-scrolling');
    if (scrollPauseTimer) root.clearTimeout(scrollPauseTimer);
    scrollPauseTimer = root.setTimeout(function () {
      scrollPauseTimer = 0;
      el.classList.remove('mk-scrolling');
    }, 150);
  }
  function syncPageHidden() {
    var el = root.document && root.document.documentElement;
    if (!el || !el.classList) return;
    el.classList.toggle('mk-page-hidden', Boolean(root.document.hidden));
  }
  if (root.document && typeof root.addEventListener === 'function') {
    root.addEventListener('scroll', markScrolling, { passive: true, capture: true });
    if (typeof root.document.addEventListener === 'function') {
      root.document.addEventListener('visibilitychange', syncPageHidden);
    }
  }


  // ---- Loading berlogo berdetail tahap nyata (23 Des 2026) ----
  // Permintaan Liandi: render ulang besar (masuk/ganti akun/ganti
  // tema) menampilkan logo + detail prosesnya, supaya terasa
  // "sedang render", bukan lag. Aturan jujur:
  // - Tiap label langkah dipasang pemanggil TEPAT sebelum tahap
  //   nyata itu jalan (await/render), lewat stepBrandLoading().
  //   Tidak ada timer kosmetik, persen karangan, atau delay palsu.
  // - Aksi instan tetap instan: watchBrandLoading() hanya
  //   menampilkan kartu bila kerja nyata belum selesai sesudah
  //   ambang 140 ms, dan menyembunyikannya segera kerja selesai
  //   (tanpa minimum-duration). Ganti tema atomik yang selesai
  //   cepat tidak pernah ditahan veil.
  // - Mode tahan (hold, login/logout/demo) tampil sampai pemanggil
  //   menyembunyikan saat selesai/gagal; failsafe 15 dtk per tahap
  //   (di-reset tiap langkah) supaya tidak nyangkut permanen.
  //   Pengecualian menunggu PIN pengguna: suspendBrandLoading()
  //   menyembunyikan kartu + mencabut failsafe selama prompt PIN
  //   (pengguna boleh berpikir selama apa pun, label "mengambil
  //   data" tidak boleh berbohong di belakang prompt), lalu
  //   resumeBrandLoading() menampilkannya lagi tepat saat tahap
  //   nyata berikutnya jalan — failsafe yang sudah lewat selama
  //   PIN tidak membuat kartu hilang permanen.
  // - Reduced-motion: kartu teks statis (animasi CSS hanya di
  //   @media no-preference), langkah tetap terbaca + aria-live.
  // - Non-blokir (pointer-events:none), z-1010 di bawah Swal 1060.
  var brandLoadingTimer = 0;
  var brandLoadingWatchTimer = 0;
  var brandLoadingHold = false;
  var brandLoadingShown = false;
  var brandLoadingSuspended = false;
  var brandLoadingLabel = '';
  var brandLoadingDetail = '';
  var brandLoadingToken = 0;
  var BRAND_LOADING_THRESHOLD_MS = 140;
  var BRAND_LOADING_FAILSAFE_MS = 15000;
  var BRAND_LOADING_EN = {
    'Mengganti tema…': 'Switching theme…',
    'Mode gelap…': 'Dark mode…',
    'Mode terang…': 'Light mode…',
    'Tampilan disesuaikan': 'Appearance updated',
    'Masuk ke akunmu…': 'Signing in…',
    'Memverifikasi email dan kata sandi': 'Verifying your email and password',
    'Memeriksa profil akun': 'Checking your account profile',
    'Menyiapkan data lokal akunmu': 'Preparing your local account data',
    'Mengambil dompet, transaksi, dan tema': 'Fetching wallets, transactions, and theme',
    'Menyusun data keuanganmu': 'Assembling your financial data',
    'Menggambar dashboard': 'Drawing your dashboard',
    'Membuat akunmu…': 'Creating your account…',
    'Mendaftarkan akun ke server': 'Registering your account with the server',
    'Masuk dengan Google…': 'Signing in with Google…',
    'Membuka halaman Google': 'Opening the Google page',
    'Menunggu kamu selesai di Google': 'Waiting for you to finish in Google',
    'Keluar dari akun…': 'Signing out…',
    'Membersihkan data akun terhapus': 'Clearing the deleted account data',
    'Mengalihkan ke Google': 'Redirecting to Google',
    'Menukar kode Google menjadi sesi': 'Exchanging the Google code for a session',
    'Mengganti akun…': 'Switching account…',
    'Memeriksa antrean offline': 'Checking the offline queue',
    'Mengamankan sesi dan data lokal': 'Securing your session and local data',
    'Menutup sesi di server': 'Closing your server session',
    'Membersihkan data lokal': 'Clearing local data',
    'Memuat sesi baru': 'Loading the new session',
    'Menyiapkan mode demo…': 'Preparing demo mode…',
    'Menyiapkan data contoh': 'Preparing sample data',
    'Keluar dari mode demo…': 'Leaving demo mode…',
    'Menyiapkan layar masuk': 'Preparing the sign-in screen'
  };
  function brandLoadingText(text) {
    var en = false;
    try { en = root.localStorage && root.localStorage.getItem('lang') === 'en'; } catch (_) { /* abaikan */ }
    if (!en || !text) return text || '';
    if (BRAND_LOADING_EN[text]) return BRAND_LOADING_EN[text];
    return text
      .replace(/^Menggambar tampilan (.+)$/, function (_, n) {
        var names = { histori: 'history', 'catat transaksi': 'the transaction form', laporan: 'reports', aset: 'assets', budgeting: 'budgeting', utang: 'debts', AI: 'AI', pengaturan: 'settings', admin: 'admin', pembaruan: 'updates' };
        return 'Drawing ' + (names[n] || n);
      })
      .replace(/^Tema (.+) diterapkan$/, function (_, n) { return 'Theme ' + (n === 'Biru' ? 'Blue' : n) + ' applied'; })
      .replace(/^Mewarnai ulang grafik tema (.+)$/, function (_, n) { return 'Recolouring ' + (n === 'Biru' ? 'Blue' : n) + ' theme charts'; })
      .replace(/^Mewarnai ulang grafik mode (gelap|terang)$/, function (_, n) { return 'Recolouring charts for ' + (n === 'gelap' ? 'dark' : 'light') + ' mode'; });
  }
  function brandLoadingEl() {
    return root.document && root.document.getElementById
      ? root.document.getElementById('mkBrandLoading') : null;
  }
  function setBrandLoadingTexts(label, detail) {
    if (label) brandLoadingLabel = label;
    if (detail !== undefined) brandLoadingDetail = detail || '';
    var el = brandLoadingEl();
    if (!el || !el.querySelector) return;
    var labelEl = el.querySelector('[data-mk-loading-label]');
    var detailEl = el.querySelector('[data-mk-loading-detail]');
    if (labelEl && label) labelEl.textContent = brandLoadingText(label);
    if (detailEl && detail !== undefined) detailEl.textContent = brandLoadingText(detail || '');
  }
  function armBrandLoadingFailsafe() {
    if (brandLoadingTimer) root.clearTimeout(brandLoadingTimer);
    brandLoadingTimer = root.setTimeout(hideBrandLoading, BRAND_LOADING_FAILSAFE_MS);
  }
  function showBrandLoading(label, detail, hold) {
    // Veil/watch tidak menimpa loading akun yang sedang ditahan.
    if (!hold && brandLoadingHold) return false;
    var el = brandLoadingEl();
    if (!el || !el.classList) return false;
    setBrandLoadingTexts(label, detail);
    brandLoadingToken += 1;
    brandLoadingShown = true;
    brandLoadingSuspended = false;
    el.classList.remove('hide');
    el.setAttribute('aria-hidden', 'false');
    if (typeof root.requestAnimationFrame === 'function') {
      root.requestAnimationFrame(function () {
        if (brandLoadingShown) el.classList.add('mk-brand-loading-open');
      });
    } else {
      el.classList.add('mk-brand-loading-open');
    }
    brandLoadingHold = Boolean(hold);
    armBrandLoadingFailsafe();
    return true;
  }
  // Langkah berikutnya dari proses yang sedang ditahan: teks diganti
  // tepat sebelum tahap nyata itu jalan. Bila belum ada loading
  // aktif (mis. sesi dipulihkan/OAuth kembali), langkah pertama ini
  // yang memulainya sebagai hold dengan label yang diberikan.
  function stepBrandLoading(detail, label, onlyIfActive) {
    if (brandLoadingSuspended) {
      // Selama prompt PIN: catat teks tahap berikutnya saja,
      // jangan tampilkan kartu dan jangan pasang failsafe —
      // resumeBrandLoading() yang menampilkannya lagi.
      setBrandLoadingTexts(label, detail);
      return true;
    }
    if (!brandLoadingHold) {
      // onlyIfActive: tahap muat awal tidak boleh MEMULAI loading
      // sendiri — cold start tamu menunggu di layar masuk, bukan
      // ditutupi kartu. Yang memulai: login/demo/finishLogin.
      if (onlyIfActive) return false;
      return showBrandLoading(label || 'Masuk ke akunmu…', detail, true);
    }
    setBrandLoadingTexts(label, detail);
    armBrandLoadingFailsafe();
    return true;
  }
  function isBrandLoadingActive() {
    return brandLoadingHold && brandLoadingShown && !brandLoadingSuspended;
  }
  // Jeda kartu selama menunggu PIN pengguna (temuan penantang
  // PR #94): kartu disembunyikan di belakang prompt PIN dan
  // failsafe 15 dtk dicabut, jadi label tahap fetch tidak
  // berbohong selama pengguna berpikir dan kartu tidak mati
  // permanen bila PIN dimasukkan sesudah 15 dtk. Hanya menjeda
  // kartu hold yang memang sedang tampil; cold start tamu
  // (tidak ada kartu) tetap tidak ditutupi apa pun.
  function suspendBrandLoading() {
    if (!brandLoadingHold || !brandLoadingShown || brandLoadingSuspended) return false;
    if (brandLoadingTimer) { root.clearTimeout(brandLoadingTimer); brandLoadingTimer = 0; }
    if (brandLoadingWatchTimer) { root.clearTimeout(brandLoadingWatchTimer); brandLoadingWatchTimer = 0; }
    brandLoadingSuspended = true;
    brandLoadingShown = false;
    brandLoadingToken += 1;
    var el = brandLoadingEl();
    if (el && el.classList) {
      el.classList.remove('mk-brand-loading-open');
      el.classList.add('hide');
      el.setAttribute('aria-hidden', 'true');
    }
    return true;
  }
  // PIN benar -> tampilkan lagi kartu mengikuti tahap nyata
  // berikutnya (detail/label boleh diganti pemanggil; bawaan:
  // teks terakhir sebelum jeda). Tanpa jeda sebelumnya, tidak
  // memulai kartu baru.
  function resumeBrandLoading(detail, label) {
    if (!brandLoadingSuspended) return false;
    brandLoadingSuspended = false;
    return showBrandLoading(label || brandLoadingLabel || 'Masuk ke akunmu…',
      detail !== undefined ? detail : brandLoadingDetail, true);
  }
  // Pantau kerja nyata (ganti tema/gelap): kartu hanya muncul bila
  // kerja belum selesai sesudah ambang, lalu hilang segera selesai.
  // Kerja cepat (< ambang) tidak pernah menampilkan apa pun.
  function watchBrandLoading(label, detail, work) {
    if (!work || typeof work.then !== 'function') return work;
    if (brandLoadingHold) return work;
    var token = ++brandLoadingToken;
    if (brandLoadingWatchTimer) root.clearTimeout(brandLoadingWatchTimer);
    var settled = false;
    brandLoadingWatchTimer = root.setTimeout(function () {
      brandLoadingWatchTimer = 0;
      if (!settled && brandLoadingToken === token && !brandLoadingHold) {
        showBrandLoading(label, detail, false);
        // showBrandLoading menaikkan token; samakan lagi supaya
        // penyelesaian kerja ini yang berhak menyembunyikan.
        brandLoadingToken = token;
      }
    }, BRAND_LOADING_THRESHOLD_MS);
    var done = function () {
      settled = true;
      if (brandLoadingToken !== token) return; // kerja lebih baru menang
      if (brandLoadingWatchTimer) { root.clearTimeout(brandLoadingWatchTimer); brandLoadingWatchTimer = 0; }
      if (brandLoadingShown && !brandLoadingHold) hideBrandLoading();
    };
    work.then(done, done);
    return work;
  }
  function hideBrandLoading() {
    var el = brandLoadingEl();
    if (brandLoadingTimer) { root.clearTimeout(brandLoadingTimer); brandLoadingTimer = 0; }
    if (brandLoadingWatchTimer) { root.clearTimeout(brandLoadingWatchTimer); brandLoadingWatchTimer = 0; }
    brandLoadingHold = false;
    brandLoadingShown = false;
    brandLoadingSuspended = false;
    if (!el || !el.classList) return false;
    var token = ++brandLoadingToken;
    el.classList.remove('mk-brand-loading-open');
    el.setAttribute('aria-hidden', 'true');
    if (reducedMotion() || typeof root.setTimeout !== 'function') {
      el.classList.add('hide');
    } else {
      root.setTimeout(function () {
        if (brandLoadingToken === token && !brandLoadingShown) el.classList.add('hide');
      }, 120);
    }
    return true;
  }

  // Indikator pil navigasi bawah yang meluncur antar-tab (pola
  // tab-pill glide, ditulis ulang transform-only): posisi dihitung
  // dari ikon tab aktif, digerakkan translateX; lebar tetap 56px
  // (w-14 ikon) jadi tanpa scale/layout. Resize = reposisi instan
  // lewat class tanpa transisi sesaat.
  // Posisi ikon nav bawah hanya berubah saat ukuran layar berubah,
  // jadi dihitung sekali per lebar layar dan disimpan. Dulu dibaca
  // (getBoundingClientRect) di tiap pindah tab tepat sesudah view
  // baru tampil = tata letak paksa sebelum frame pertama.
  // Cache dibatalkan hanya lewat event resize/orientationchange:
  // membaca window.innerWidth di sini juga memaksa tata letak.
  var navOffsets = {};
  function slideNavIndicator(animate) {
    var nav = root.document && root.document.getElementById
      ? root.document.getElementById('mobileBottomNav') : null;
    if (!nav || !nav.querySelector) return false;
    var indicator = nav.querySelector('.mk-nav-indicator');
    var active = nav.querySelector('.mobile-nav-active .mobile-nav-icon');
    if (!indicator || !active || typeof active.getBoundingClientRect !== 'function') return false;
    var key = active.closest && active.closest('[data-mobile-nav]')
      ? active.closest('[data-mobile-nav]').getAttribute('data-mobile-nav') : '';
    var x = key ? navOffsets[key] : undefined;
    if (typeof x !== 'number') {
      var navRect = nav.getBoundingClientRect();
      var iconRect = active.getBoundingClientRect();
      if (!navRect.width || !iconRect.width) return false;
      x = iconRect.left - navRect.left + (iconRect.width - 56) / 2;
      if (key) navOffsets[key] = x;
    }
    if (!animate || reducedMotion()) indicator.classList.add('mk-nav-indicator-instant');
    indicator.style.transform = 'translateX(' + Math.round(x) + 'px)';
    indicator.classList.add('mk-nav-indicator-ready');
    if (indicator.classList.contains('mk-nav-indicator-instant')
      && typeof root.requestAnimationFrame === 'function') {
      root.requestAnimationFrame(function () {
        indicator.classList.remove('mk-nav-indicator-instant');
      });
    }
    return true;
  }
  if (root.document && typeof root.addEventListener === 'function') {
    root.addEventListener('resize', function () { navOffsets = {}; slideNavIndicator(false); }, { passive: true });
    root.addEventListener('orientationchange', function () { navOffsets = {}; slideNavIndicator(false); }, { passive: true });
  }

  root.mkMotion = {
    reducedMotion: reducedMotion,
    armUserMotion: armUserMotion,
    userMotionArmed: userMotionArmed,
    withoutMotion: withoutMotion,
    enterView: enterView,
    staggerIn: staggerIn,
    countMoney: countMoney,
    cycleRibbon: cycleRibbon,
    pop: pop,
    fabSpin: fabSpin,
    shake: shake,
    fillBars: fillBars,
    highlight: highlight,
    exitItem: exitItem,
    revealTray: revealTray,
    enterPanel: enterPanel,
    savedMoment: savedMoment,
    showBrandLoading: showBrandLoading,
    stepBrandLoading: stepBrandLoading,
    suspendBrandLoading: suspendBrandLoading,
    resumeBrandLoading: resumeBrandLoading,
    watchBrandLoading: watchBrandLoading,
    isBrandLoadingActive: isBrandLoadingActive,
    hideBrandLoading: hideBrandLoading,
    slideNavIndicator: slideNavIndicator
  };
  // Helper murni diekspos untuk tes (pola __mkPro di modul lain).
  root.__mkMotionPure = {
    clamp01: clamp01,
    cycleProgress: cycleProgress,
    shouldCountMoney: shouldCountMoney,
    viewDirection: viewDirection,
    barFraction: barFraction,
    markScrolling: markScrolling,
    syncPageHidden: syncPageHidden,
    DUR: DUR
  };
})(typeof window !== 'undefined' ? window : globalThis);
