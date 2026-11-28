// Probe first-paint: FCP + LCP + kapan mk-theme.css mulai/selesai diunduh (Slow 4G).
// Cara pakai: node ub-probe-fcp.mjs [url] — default http://127.0.0.1:8901/
import { createRequire } from 'module';
const require = createRequire('/home/hatch/workspace/konoha-test-app/package.json');
const { chromium } = require('@playwright/test');
const APP_URL = process.argv[2] || 'http://127.0.0.1:8901/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({ headless: true });
for (let run = 1; run <= 2; run++) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 });
  const t0 = Date.now();
  await page.goto(APP_URL, { waitUntil: 'load', timeout: 120000 });
  const wall = Date.now() - t0;
  await sleep(1000);
  const data = await page.evaluate(() => {
    const nav = performance.getEntriesByType('navigation')[0];
    const paints = performance.getEntriesByType('paint').map((p) => ({ name: p.name, startTime: Math.round(p.startTime) }));
    const lcp = performance.getEntriesByType('largest-contentful-paint').map((e) => Math.round(e.startTime));
    const theme = performance.getEntriesByType('resource').filter((r) => r.name.includes('mk-theme')).map((r) => ({
      startTime: Math.round(r.startTime), responseEnd: Math.round(r.responseEnd),
      transferSize: r.transferSize, decodedBodySize: r.decodedBodySize,
    }));
    const css = performance.getEntriesByType('resource').filter((r) => r.initiatorType === 'link' || r.name.endsWith('.css')).map((r) => ({
      name: r.name.split('/').slice(-2).join('/'), startTime: Math.round(r.startTime),
      responseEnd: Math.round(r.responseEnd), transferSize: r.transferSize,
    }));
    return {
      nav: { domContentLoaded: Math.round(nav.domContentLoadedEventEnd), load: Math.round(nav.loadEventEnd), responseEnd: Math.round(nav.responseEnd), transferSize: nav.transferSize },
      paints, lcp, theme, css,
    };
  });
  console.log(`\n=== run ${run} wall goto->load: ${wall} ms`);
  console.log(JSON.stringify(data, null, 2));
  await ctx.close();
}
await browser.close();
