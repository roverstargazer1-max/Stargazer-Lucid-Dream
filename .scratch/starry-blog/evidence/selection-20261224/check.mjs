// Run against the dual-theme preview. Screenshots are optional and stay local.
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { join } from 'node:path';

const engines = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.STARFIELD_TEST_URL || 'http://127.0.0.1:4175/';

for (const engine of process.env.ENGINE ? [process.env.ENGINE] : ['chromium', 'webkit']) {
  const browser = await engines[engine].launch(engine === 'chromium' ? { channel: 'chromium' } : {});
  try {
    for (const mobile of [false, true]) {
      const viewport = mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 };
      const page = await browser.newPage({ viewport, hasTouch: mobile, isMobile: mobile,
        reducedMotion: mobile ? 'reduce' : 'no-preference' });
      page.setDefaultTimeout(9000);
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      const cdp = mobile && engine === 'chromium' ? await page.context().newCDPSession(page) : null;
      // Observe only the selected article's gradient curve on the main sky layer.
      await page.addInitScript(() => {
        const proto = CanvasRenderingContext2D.prototype;
        const { clearRect, createLinearGradient } = proto;
        proto.clearRect = function (...args) {
          if (this.canvas.id === 'sky') window.guide = null;
          return clearRect.apply(this, args);
        };
        const curves = new WeakMap();
        proto.createLinearGradient = function (x, y, endX, endY) {
          const gradient = createLinearGradient.call(this, x, y, endX, endY);
          if (this.canvas.id === 'sky') curves.set(gradient, { x, y, endX, endY });
          return gradient;
        };
        const curve = proto.bezierCurveTo;
        proto.bezierCurveTo = function (...args) {
          if (this.canvas.id === 'sky' && curves.has(this.strokeStyle)) window.guide = curves.get(this.strokeStyle);
          return curve.apply(this, args);
        };
      });
      const click = selector => mobile ? page.locator(selector).first().tap() : page.locator(selector).first().click();
      const ready = () => page.waitForFunction(() => !document.querySelector('#preview').hidden &&
        !document.querySelector('#preview').hasAttribute('aria-busy') &&
        document.querySelector('#read-button:enabled') && window.guide);
      await page.goto(base);
      await page.waitForFunction(() => document.body.classList.contains('starry-ready'));
      await click('#room-thought');
      await page.waitForFunction(() => document.body.dataset.room === 'outside' &&
        !document.body.dataset.arrival && document.querySelector('.star-target:not([hidden])'));
      await click('.star-target:not([hidden])');
      await ready();
      const title = await page.textContent('#preview-title');
      const star = page.locator('.star-target.is-selected');
      const id = await star.getAttribute('data-article-id');
      const start = await star.boundingBox();
      const x = Math.round(start.x + start.width / 2), y = Math.round(start.y + start.height / 2);
      const touch = (type, x) => cdp.send('Input.dispatchTouchEvent', {
        type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
      });
      async function drag(from, to, offscreen) {
        if (cdp) await touch('touchStart', from);
        else { await page.mouse.move(from, y); await page.mouse.down(); }
        await wait(550);
        for (let i = 1; i <= 8; i++) {
          const position = Math.round(from + (to - from) * i / 8);
          if (cdp) await touch('touchMove', position);
          else await page.mouse.move(position, y);
        }
        await page.waitForFunction(hidden => document.querySelector('.star-target.is-selected')?.hidden === hidden &&
          window.guide && (!hidden || window.guide.x < 24), offscreen);
        assert.equal(await page.isEnabled('#read-button'), true);
        if (cdp) await touch('touchEnd');
        else await page.mouse.up();
        await ready();
        assert.equal(await star.getAttribute('data-article-id'), id);
        assert.equal(await page.textContent('#preview-title'), title);
        assert.equal(await star.isHidden(), offscreen);
        assert.equal(await page.isVisible('#reader'), false);
      }
      await drag(x, 18, true);
      if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, engine + '-' + viewport.width + '.png') });
      await page.setViewportSize({ width: viewport.width, height: viewport.height - 12 });
      await page.setViewportSize(viewport);
      await ready();
      assert.ok(await star.isHidden(), 'resizing keeps a panned view');
      await click('#read-button');
      await page.waitForFunction(() => document.body.dataset.reading === 'open');
      assert.equal(await page.textContent('#reader-title'), title);
      assert.equal(await page.inputValue('#reader-zoom'), mobile ? '100' : '85');
      await click('#close-reader');
      await ready();
      assert.ok(await star.isHidden(), 'returning from the reader preserves the view');
      assert.ok(await page.evaluate(() => window.guide.x < 24));
      await drag(18, x, false);
      const point = await page.evaluate(() => window.guide);
      assert.ok(Math.hypot(point.x - x, point.y - y) < 3, 'the curve reconnects to the selected star');
      if (mobile) await page.touchscreen.tap(140, 155);
      else await page.mouse.click(470, 155);
      await page.waitForFunction(() => document.querySelector('#preview').hidden && !window.guide &&
        !document.querySelector('.star-target.is-selected'));
      assert.deepEqual(errors, []);
      console.log('PASS', engine, viewport.width, cdp ? 'touch drag' : 'mouse drag', title);
      await page.close();
    }
  } finally { await browser.close(); }
}
