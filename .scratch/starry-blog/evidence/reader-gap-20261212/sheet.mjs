// Run on the local dual-theme build. Optional SITE may point to a read-only deploy.
import assert from 'node:assert/strict';

const engines = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const site = process.env.SITE || 'http://127.0.0.1:4175/';
const enginesToRun = process.env.ENGINE ? [process.env.ENGINE] : ['chromium', 'webkit'];

async function check(page, zoom) {
  const geometry = await page.evaluate(zoom => {
    const scroll = document.querySelector('#reading-scroll');
    const slider = document.querySelector('#reader-zoom');
    if (slider.valueAsNumber !== zoom) {
      slider.valueAsNumber = zoom;
      slider.dispatchEvent(new Event('input', { bubbles: true }));
    }
    const box = selector => document.querySelector(selector).getBoundingClientRect();
    const sheet = box('#reader .article');
    const footer = box('#reader .reading-footer');
    const viewport = scroll.getBoundingClientRect();
    return {
      top: sheet.top - viewport.top + scroll.scrollTop,
      gap: footer.top - sheet.bottom,
      footer: box('#reader').bottom - footer.bottom,
      overflow: scroll.scrollWidth - scroll.clientWidth,
      progress: document.querySelector('#reading-progress').textContent,
      remaining: scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop,
      fits: scroll.scrollHeight === scroll.clientHeight,
    };
  }, zoom);
  const context = JSON.stringify({ ...page.viewportSize(), zoom, ...geometry });
  assert.ok(geometry.gap < 1, 'Paper stops above the footer ' + context);
  assert.ok(Math.abs(geometry.top) < 1 && Math.abs(geometry.footer) < 1 && !geometry.overflow, context);
  // The sheet extends below the footer by the remaining scroll distance.
  // scrollHeight is rounded, while client rects retain fractions of a pixel.
  assert.ok(Math.abs(geometry.gap + geometry.remaining) < 1, context);
  return geometry;
}

for (const engine of enginesToRun) {
  const browser = await engines[engine].launch(engine === 'chromium' ? { channel: 'chromium' } : {});
  try {
    for (const mobile of [false, true]) {
      const sizes = mobile ? [[390, 844], [320, 568], [844, 390], [430, 932]] :
        [[1512, 982], [1280, 720], [761, 990], [1200, 1560]];
      const page = await browser.newPage({
        viewport: { width: sizes[0][0], height: sizes[0][1] },
        isMobile: mobile && engine !== 'firefox', hasTouch: mobile, deviceScaleFactor: 2, reducedMotion: 'reduce',
      });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      const open = async path => {
        await page.goto(new URL(path, site).href, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => document.body.dataset.reading === 'open');
        await page.evaluate(() => document.fonts.ready);
      };
      await open('2025/11/17/随笔1/');
      const original = await check(page, mobile ? 100 : 70);
      if (!mobile) {
        assert.ok(original.fits && original.progress === '100%', JSON.stringify(original));
      }
      const closed = await page.locator('#article-comments form').count() === 0;
      let fits = 0;
      for (const [width, height] of sizes) {
        await page.setViewportSize({ width, height });
        for (let zoom = 60; zoom <= 120; zoom++) {
          if ((await check(page, zoom)).fits) fits++;
        }
      }
      await open('2026/10/24/设计思路与灵感/');
      const scroll = page.locator('#reading-scroll');
      for (const zoom of [60, 70, 91, 100, 120]) {
        await check(page, zoom);
        for (const fraction of [0, .5, 1]) {
          await scroll.evaluate((el, n) => { el.scrollTop = n * (el.scrollHeight - el.clientHeight); }, fraction);
          await page.waitForFunction(() => {
            const scroller = document.querySelector('#reading-scroll');
            const offset = document.querySelector('.reading-footer').style.getPropertyValue('--reading-paper-offset');
            return Math.abs(parseFloat(offset) + scroller.scrollTop + scroller.getBoundingClientRect().height) < 1;
          });
          const result = await check(page, zoom);
          if (fraction === 1) assert.equal(result.progress, '100%');
        }
      }
      if (closed && mobile) {
        // Closed comments are served as HTML even if the interactive scene fails.
        let modules = 0;
        page.on('request', request => { if (request.url().includes('/js/article-comments.js')) modules++; });
        await page.route('**/starry/index.json', route => route.abort());
        await page.reload();
        await page.waitForFunction(() => document.querySelector('#world').hidden);
        assert.equal(await page.locator('#static-article-fallback #article-comments h2').textContent(), '留言尚未开放');
        assert.equal(modules, 0);
      }
      assert.deepEqual(errors, []);
      console.log(engine, mobile ? 'touch' : 'desktop', sizes.length * 61, 'short article checks,', fits, 'fit without scrolling, 15 long article checks');
      await page.close();
    }
  } finally { await browser.close(); }
}
