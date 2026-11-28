// Probe LCP rinci: semua entri LCP (waktu, ukuran, elemen) + FCP + timing CSS.
// Cara pakai: node ub-probe-lcp.mjs [url]
import { createRequire } from 'module';
const require = createRequire('/home/hatch/workspace/konoha-test-app/package.json');
const { chromium } = require('@playwright/test');
const APP_URL = process.argv[2] || 'http://127.0.0.1:8901/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({ headless: true });
for (let run = 1; run <= 2; run++) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  await page.addInitScript(() => {
    window.__lcpEntries = [];
    try {
      const po = new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          window.__lcpEntries.push({
            startTime: Math.round(e.startTime), size: e.size,
            element: e.element ? `${e.element.tagName}.${String(e.element.className).slice(0, 60)}#${e.element.id || ''}` : null,
            url: e.url || null,
          });
        }
      });
      po.observe({ type: 'largest-contentful-paint', buffered: true });
    } catch (err) { window.__lcpError = String(err); }
  });
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 });
  const t0 = Date.now();
  await page.goto(APP_URL, { waitUntil: 'load', timeout: 120000 });
  const wall = Date.now() - t0;
  await sleep(2500);
  const data = await page.evaluate(() => {
    const paints = performance.getEntriesByType('paint').map((p) => ({ name: p.name, startTime: Math.round(p.startTime) }));
    const css = performance.getEntriesByType('resource')
      .filter((r) => r.name.endsWith('.css') || r.name.includes('mk-theme'))
      .map((r) => ({ name: r.name.split('/').slice(-2).join('/'), startTime: Math.round(r.startTime), responseEnd: Math.round(r.responseEnd) }));
    const nav = performance.getEntriesByType('navigation')[0];
    return { paints, lcpEntries: window.__lcpEntries, lcpError: window.__lcpError || null, css, responseEnd: Math.round(nav.responseEnd) };
  });
  console.log(`\n=== ${APP_URL} run ${run} wall: ${wall} ms`);
  console.log(JSON.stringify(data, null, 2));
  await ctx.close();
}
await browser.close();
