// Kalibrasi runner untuk gerbang performa relatif (v3.28).
//
// Masalah: ambang absolut (mis. tema 150 ms) dituning di satu mesin.
// Runner CI bersama kadang 1,5-3x lebih lambat untuk alasan yang tidak
// ada hubungannya dengan kode (tetangga VM, CPU berbeda), jadi gerbang
// merah palsu lalu ditelan retry.
//
// Solusi: sebelum mengukur, halaman yang SAMA dengan throttle CPU yang
// SAMA menjalankan beban sintetis tetap (bangun DOM, ganti kelas yang
// memaksa style recalc + layout, sort angka). Median beban ini adalah
// "baseline runner". Ambang efektif:
//
//   ambang = clamp(ambangAcuan * (baseline / BASELINE_ACUAN_MS),
//                  ambangAcuan, ambangAcuan * MAX_SCALE)
//
// Runner secepat mesin acuan (atau lebih cepat) tetap memakai ambang
// acuan yang ketat; runner lebih lambat mendapat ambang sebanding,
// dibatasi MAX_SCALE supaya regresi besar tetap merah. Baseline dan
// ambang efektif dicetak di log untuk menajamkan BASELINE_ACUAN_MS
// berbasis data runner sungguhan.

// Median beban kalibrasi di mesin acuan (runner CI tempat ambang acuan
// dituning, throttle 4x, Chromium Playwright headless). ESTIMASI AWAL
// 27 Des 2026: laptop dev terukur baseline median 194 ms (185-229) dengan
// pindah tema 154-330 ms, sedangkan CI tercatat 53-74 ms untuk kerja
// tema yang sama (~3,5x lebih cepat) -> ~55-60 ms. Tajamkan dari baris
// log "perf baseline runner" job E2E di CI. Lihat docs/E2E.md.
const BASELINE_REF_MS = 60;
const MAX_SCALE = 3;

async function measureBaseline(page, rounds = 7) {
  const samples = [];
  for (let i = 0; i < rounds; i += 1) {
    samples.push(await page.evaluate(() => {
      const t0 = performance.now();
      const nums = [];
      for (let n = 0; n < 30000; n += 1) nums.push((n * 7919) % 10007);
      nums.sort((a, b) => a - b);
      const fmt = new Intl.NumberFormat('id-ID');
      const labels = [];
      for (let n = 0; n < 2000; n += 1) labels.push('Rp ' + fmt.format(nums[n] * 1000));
      // DOM kecil di batas layout (contain: strict): layout paksa hanya
      // menyentuh subpohon ini, bukan dokumen seed 5.000 transaksi.
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;left:-10000px;top:0;width:320px;height:320px;contain:strict;overflow:hidden';
      for (let r = 0; r < 200; r += 1) {
        const row = document.createElement('div');
        row.style.cssText = 'display:flex;gap:4px;padding:2px';
        row.textContent = labels[r];
        host.appendChild(row);
      }
      document.body.appendChild(host);
      void host.offsetHeight;
      host.style.fontSize = '13px';
      void host.offsetHeight;
      host.remove();
      return performance.now() - t0;
    }));
  }
  const sorted = [...samples].sort((a, b) => a - b);
  return { median: sorted[Math.floor(sorted.length / 2)], samples };
}

function relativeBudget(referenceBudgetMs, baselineMs) {
  const scale = Math.min(MAX_SCALE, Math.max(1, baselineMs / BASELINE_REF_MS));
  return { budget: referenceBudgetMs * scale, scale };
}

module.exports = { measureBaseline, relativeBudget, BASELINE_REF_MS, MAX_SCALE };
