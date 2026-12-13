// Run against a fresh local preview. Set PLAYWRIGHT_MODULE to an installed Playwright ES module.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.STARFIELD_TEST_URL || 'http://127.0.0.1:4175/';
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chromium' });
const metrics = [];
try {
  for (const mobile of [false, true]) for (const reduce of [false, true]) {
    const context = await browser.newContext({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
      isMobile: mobile, hasTouch: mobile, reducedMotion: reduce ? 'reduce' : 'no-preference',
    });
    const p = await context.newPage(), errors = [];
    p.on('pageerror', e => errors.push(e.message));
    p.setDefaultTimeout(12000);
    const profile = await context.newCDPSession(p);
    await profile.send('Performance.enable');
    await p.addInitScript(() => {
      let frames = 0, sky = 0, bounds = 0, writes = 0;
      const raf = window.requestAnimationFrame;
      window.requestAnimationFrame = fn => raf.call(window, time => { frames++; fn(time); });
      const clear = CanvasRenderingContext2D.prototype.clearRect;
      CanvasRenderingContext2D.prototype.clearRect = function (...args) {
        if (this.canvas.id === 'sky') sky++;
        return clear.apply(this, args);
      };
      const rect = Element.prototype.getBoundingClientRect;
      Element.prototype.getBoundingClientRect = function () { bounds++; return rect.call(this); };
      new MutationObserver(mutations => { writes += mutations.length; })
        .observe(document, { attributes: true, subtree: true });
      window.collect = () => {
        const data = { frames, sky, bounds, writes };
        frames = sky = bounds = writes = 0;
        return data;
      };
      new MutationObserver((_, listener) => {
        if (!document.body?.classList.contains('starry-ready')) return;
        window.readyMs = Math.round(performance.now());
        listener.disconnect();
      }).observe(document, { attributes: true, subtree: true, attributeFilter: ['class'] });
    });
    const read = async () => Object.fromEntries((await profile.send('Performance.getMetrics')).metrics
      .map(item => [item.name, item.value]));
    const sample = async task => {
      await p.evaluate(() => window.collect());
      const from = await read();
      await task();
      const to = await read();
      const delta = key => +(1000 * (to[key] - from[key])).toFixed(1);
      return { ms: delta('Timestamp'), ...(await p.evaluate(() => window.collect())),
        styleMs: delta('RecalcStyleDuration'), layoutMs: delta('LayoutDuration'), scriptMs: delta('ScriptDuration') };
    };
    const wait = ms => p.waitForTimeout(ms);
    const data = { mobile, reduce };
    await p.goto(base, { waitUntil: 'domcontentloaded' });
    await p.waitForFunction(() => window.readyMs);
    data.readyMs = await p.evaluate(() => window.readyMs);
    await wait(600);
    data.room = await p.evaluate(() => {
      const assets = performance.getEntriesByType('resource');
      return { requests: assets.length, bodyBytes: assets.reduce((n, r) => n + r.encodedBodySize, 0) };
    });
    data.idleRoom = await sample(() => wait(850));
    data.enter = await sample(async () => {
      await p.locator('#room-thought').click();
      await p.waitForFunction(() => document.body.dataset.room === 'outside' && !document.body.dataset.arrival);
    });
    await wait(1050);
    data.explore = await sample(() => wait(850));
    data.search = await sample(async () => {
      await p.locator('#search-entry').click();
      await p.waitForFunction(() => document.querySelector('#star-search').open && !document.querySelector('#star-search').dataset.motion);
    });
    const result = p.locator('.search-result').first();
    await result.focus();
    data.toReader = await sample(async () => {
      await result.press('Enter');
      await p.waitForFunction(() => document.body.dataset.reading === 'open');
    });
    await wait(400);
    data.idleReader = await sample(() => wait(1000));
    data.next = await sample(async () => {
      await p.locator('.article-pagination-previous').evaluate(node => node.click());
      await p.waitForFunction(() => document.querySelector('#reader-title')?.textContent.includes('设计思路') && document.body.dataset.reading === 'open');
    });
    data.close = await sample(async () => {
      await p.keyboard.press('Escape');
      await p.waitForFunction(() => !document.querySelector('#reader').open);
    });
    assert.deepEqual(errors, []);
    metrics.push(data);
    console.log(JSON.stringify(data));
    await context.close();
  }
  if (process.argv[2]) await fs.writeFile(process.argv[2], JSON.stringify(metrics, null, 2) + '\n');
} finally { await browser.close(); }
