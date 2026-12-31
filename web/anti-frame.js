// Anti-clickjacking (Gelombang 8). GitHub Pages tidak bisa mengirim header
// X-Frame-Options / CSP frame-ancestors, dan frame-ancestors diabaikan di
// meta CSP. Bila halaman dimuat di dalam frame situs lain, halaman
// disembunyikan lalu jendela teratas diarahkan ke halaman ini.
(function () {
  if (window.top === window.self) return;
  document.documentElement.style.display = 'none';
  try {
    window.top.location = window.self.location.href;
  } catch (_) {
    // Frame sandbox tanpa allow-top-navigation: halaman tetap tersembunyi.
  }
})();
