/**
 * Homepage performance probe (lab measurement, not field data).
 *
 *   node scripts/measure-homepage.mjs http://localhost:3200 [label]
 *
 * Loads "/" in Chrome three times per profile with a cold cache and reports the median LCP, CLS,
 * FCP, transferred bytes and request count. The mobile profile emulates a 390x844 phone with
 * 4x CPU slowdown and a ~10 Mbps / 40 ms RTT network, so numbers are comparable between runs on
 * the same machine, not with Lighthouse scores.
 */
import { chromium } from '@playwright/test';

const base = process.argv[2] ?? 'http://localhost:3200';
const label = process.argv[3] ?? 'run';
const RUNS = 3;

const profiles = {
  desktop: { viewport: { width: 1440, height: 900 }, cpu: 1, network: null },
  mobile: {
    viewport: { width: 390, height: 844 },
    isMobile: true,
    deviceScaleFactor: 3,
    cpu: 4,
    network: { latency: 40, downloadThroughput: 1_250_000, uploadThroughput: 375_000 },
  },
};

async function once(browser, p) {
  const ctx = await browser.newContext({
    viewport: p.viewport,
    isMobile: p.isMobile,
    deviceScaleFactor: p.deviceScaleFactor ?? 1,
  });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  if (p.network) await cdp.send('Network.emulateNetworkConditions', { offline: false, ...p.network });
  if (p.cpu > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: p.cpu });
  let bytes = 0;
  let requests = 0;
  const byType = {};
  const types = new Map();
  cdp.on('Network.responseReceived', (e) => types.set(e.requestId, e.type));
  cdp.on('Network.loadingFinished', (e) => {
    bytes += e.encodedDataLength;
    requests++;
    const t = types.get(e.requestId) ?? 'Other';
    byType[t] = (byType[t] ?? 0) + e.encodedDataLength;
  });
  await page.addInitScript(() => {
    window.__perf = { lcp: 0, cls: 0 };
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) window.__perf.lcp = e.startTime;
    }).observe({ type: 'largest-contentful-paint', buffered: true });
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) if (!e.hadRecentInput) window.__perf.cls += e.value;
    }).observe({ type: 'layout-shift', buffered: true });
  });
  await page.goto(base + '/', { waitUntil: 'load', timeout: 120_000 });
  await page.waitForTimeout(3000);
  const m = await page.evaluate(() => ({
    ...window.__perf,
    fcp: performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0,
    load: performance.getEntriesByType('navigation')[0]?.loadEventEnd ?? 0,
  }));
  await ctx.close();
  return { ...m, bytes, requests, byType };
}

const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

const browser = await chromium.launch({ channel: process.env.E2E_BROWSER_CHANNEL === 'chromium' ? undefined : 'chrome' });
const out = { label, base, at: new Date().toISOString(), profiles: {} };
for (const [name, p] of Object.entries(profiles)) {
  await once(browser, p); // warm the server (ISR render / image optimiser), not measured
  const runs = [];
  for (let i = 0; i < RUNS; i++) runs.push(await once(browser, p));
  out.profiles[name] = {
    lcpMs: Math.round(median(runs.map((r) => r.lcp))),
    fcpMs: Math.round(median(runs.map((r) => r.fcp))),
    cls: Number(median(runs.map((r) => r.cls)).toFixed(4)),
    loadMs: Math.round(median(runs.map((r) => r.load))),
    transferKB: Math.round(median(runs.map((r) => r.bytes)) / 1024),
    requests: median(runs.map((r) => r.requests)),
    byTypeKB: Object.fromEntries(
      Object.entries(runs[0].byType).map(([k, v]) => [k, Math.round(v / 1024)]),
    ),
  };
}
await browser.close();
console.log(JSON.stringify(out, null, 2));
