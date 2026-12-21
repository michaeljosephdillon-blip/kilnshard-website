// End-to-end + runtime-performance smoke test: boots the real game in headless Chrome,
// drives the UI, and fails on any console/page error, off-device request or blown budget.
// Run: node ci/e2e.mjs   (needs puppeteer-core; CI installs it with --no-save)
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const CHROME = process.env.CHROME_PATH || ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(existsSync);
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg' };

// Budgets are deliberately loose (software-rendered headless Chrome on shared CI runners);
// they catch regressions of an order of magnitude, not noise.
// Static page on GPU-less CI runners: the frame budget only catches a hung main thread.
const BUDGET = { domContentLoadedMs: 5000, loadMs: 10000, avgFrameMs: 2000, minFrames: 1 };

const server = http.createServer(async (req, res) => {
  try {
    let p = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (p === '/favicon.ico') { res.writeHead(204).end(); return; }
    if (p.endsWith('/')) p += 'index.html';
    const file = join(ROOT, p);
    if (!file.startsWith(ROOT)) { res.writeHead(403).end(); return; }
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream' }).end(body);
  } catch { res.writeHead(404).end('not found'); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = 'http://127.0.0.1:' + server.address().port;

const problems = [];
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
let failed = false;
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 412, height: 800, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  page.on('console', (m) => { if (m.type() === 'error') problems.push('console.error: ' + m.text()); });
  page.on('pageerror', (e) => problems.push('pageerror: ' + (e.stack || e.message)));
  page.on('requestfailed', (r) => problems.push('request failed: ' + r.url() + ' ' + (r.failure()?.errorText || '')));
  page.on('response', (r) => { if (r.status() >= 400) problems.push('HTTP ' + r.status() + ': ' + r.url()); });
  page.on('request', (r) => { if (!r.url().startsWith(origin) && !r.url().startsWith('data:') && !r.url().startsWith('blob:')) problems.push('off-device request (app must be offline): ' + r.url()); });

  await page.goto(origin + '/index.html', { waitUntil: 'load' });
  const nav = await page.evaluate(() => { const n = performance.getEntriesByType('navigation')[0]; return { dcl: n.domContentLoadedEventEnd, load: n.loadEventEnd }; });
  console.log('perf: domContentLoaded ' + nav.dcl.toFixed(0) + ' ms, load ' + nav.load.toFixed(0) + ' ms');
  if (nav.dcl > BUDGET.domContentLoadedMs) problems.push('domContentLoaded ' + nav.dcl + ' ms over budget ' + BUDGET.domContentLoadedMs);
  if (nav.load > BUDGET.loadMs) problems.push('load ' + nav.load + ' ms over budget ' + BUDGET.loadMs);

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const visible = (sel) => page.$eval(sel, (e) => !!(e.offsetParent || e.getClientRects().length) && !e.hidden && getComputedStyle(e).visibility !== 'hidden').catch(() => false);
  // Real pointer click; falls back to a DOM click when a decorative layer sits over the target.
  const click = async (sel) => {
    await page.waitForSelector(sel, { visible: true, timeout: 10000 });
    try { await page.click(sel); } catch { await page.$eval(sel, (e) => e.click()); }
  };
  const step = (msg) => console.log('e2e: ' + msg);
  const expect = (cond, msg) => { if (!cond) problems.push('expectation failed: ' + msg); };

  step('home page content');
  await page.waitForSelector('h1', { timeout: 10000 });
  expect((await page.$eval('h1', (e) => e.textContent.trim())).length > 0, 'h1 has text');
  expect((await page.$$('img')).length > 0, 'page has images');
  const broken = await page.$$eval('img', (imgs) => imgs.filter((i) => !i.complete || i.naturalWidth === 0).map((i) => i.src));
  expect(broken.length === 0, 'all images load: ' + broken.join(', '));
  step('scroll the full page and follow in-page anchors');
  for (const a of await page.$$eval('a[href^="#"]', (as) => as.map((x) => x.getAttribute('href')).filter((h) => h.length > 1).slice(0, 5))) {
    await page.evaluate((h) => { const el = document.querySelector(h); if (el) el.scrollIntoView(); }, a);
    await sleep(100);
  }
  const nt = await page.$('#nav-toggle');
  if (nt && await nt.isIntersectingViewport()) { await click('#nav-toggle'); expect(await page.$eval('#site-nav', (e) => e.classList.contains('open')), 'nav toggle opens menu'); }

  // Runtime performance: average frame interval while the game is live.
  const frames = await page.evaluate(() => new Promise((res) => {
    let n = 0; const t0 = performance.now();
    const tick = (t) => { n++; if (t - t0 >= 2000) res({ n, ms: t - t0 }); else requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  }));
  const avg = frames.ms / frames.n;
  console.log('perf: ' + frames.n + ' frames in ' + frames.ms.toFixed(0) + ' ms (avg ' + avg.toFixed(1) + ' ms/frame)');
  if (frames.n < BUDGET.minFrames) problems.push('only ' + frames.n + ' frames in 2 s');
  if (avg > BUDGET.avgFrameMs) problems.push('avg frame ' + avg.toFixed(1) + ' ms over budget ' + BUDGET.avgFrameMs);
} catch (e) {
  problems.push('e2e flow threw: ' + (e.stack || e));
} finally {
  await browser.close();
  server.close();
}
if (problems.length) { console.error('E2E FAILED (site):\n - ' + problems.join('\n - ')); process.exit(1); }
console.log('E2E OK (site)');
