// Local preview only. All comment requests are intercepted to keep the SQLite store untouched.
import assert from 'node:assert/strict';

const engines = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const preview = 'http://127.0.0.1:4175/';
const article = preview + '2026/05/14/慢/#article-comments';

const enginesToRun = process.env.ENGINE ? [process.env.ENGINE] : ['chromium', 'webkit'];
for (const engine of enginesToRun) {
  const browser = await engines[engine].launch(engine === 'chromium' ? { channel: 'chromium' } : {});
  try {
    for (const [width, height, zoom, touch] of [[1512, 982, 70, false], [390, 844, 100, true], [320, 568, 120, true], [844, 390, 60, true]]) {
      const page = await browser.newPage({ viewport: { width, height }, isMobile: touch && engine !== 'firefox', hasTouch: touch,
        deviceScaleFactor: 2, reducedMotion: 'reduce' });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      page.setDefaultTimeout(10000);
      await page.addInitScript(value => localStorage.setItem('starfield.readerZoomPercent', String(value)), zoom);
      if (process.env.FALLBACK) {
        await page.addInitScript(() => {
          const supports = CSS.supports.bind(CSS);
          CSS.supports = (...args) => args[0] === 'field-sizing' ? false : supports(...args);
        });
      }
      let sends = 0, failRead = false;
      const rows = [];
      await page.route('**/__preview/api/comment**', async route => {
        const request = route.request();
        assert.ok(request.url().startsWith(preview));
        const send = request.method() === 'POST';
        if ((send && ++sends === 1) || (!send && failRead)) return route.abort();
        if (send) rows.unshift({ ...request.postDataJSON(), insertedAt: '2026-09-30T04:00:00Z', objectId: String(sends) });
        const data = send ? { status: 'approved' } : { data: rows, count: rows.length, totalPages: Number(rows.length > 0) };
        return route.fulfill({ json: { errno: 0, data } });
      });
      await page.goto(article);
      if (process.env.FALLBACK) await page.addStyleTag({ content: '.comment-form textarea { field-sizing: fixed }' });
      await page.waitForFunction(() => document.querySelector('.comment-form textarea')?.placeholder.includes('第一条'));
      assert.equal(await page.getAttribute('#comment-sky', 'data-api'), '/__preview/api/comment');
      const section = page.locator('#article-comments');
      const nick = section.getByRole('textbox', { name: '昵称' });
      const message = section.getByRole('textbox', { name: '留言内容' });
      const send = section.getByRole('button', { name: '发表留言' });
      const status = section.locator('[data-comment-status]');
      const length = section.locator('[data-comment-length]');
      const measure = () => section.evaluate(element => {
        const rect = selector => document.querySelector(selector).getBoundingClientRect();
        const scroller = document.querySelector('#reading-scroll');
        const box = element.getBoundingClientRect();
        return {
          width: box.width, overflow: scroller.scrollWidth - scroller.clientWidth,
          divider: box.top - rect('.article-pagination').bottom,
          heading: rect('#article-comments h2').top - box.top,
          clear: rect('.comment-trail').top >= rect('.article-pagination').bottom - 1
            && rect('.comment-trail').bottom < rect('#article-comments h2').top,
          inside: rect('.comment-signature input').right < rect('.comment-send').left
            && rect('.comment-send').right <= box.right + 1,
          progress: document.querySelector('#reading-progress').textContent,
        };
      });
      await page.evaluate(() => document.fonts.ready);
      const initial = await measure();
      assert.ok(initial.clear && initial.heading > 8 && initial.divider > 10 && initial.inside, JSON.stringify(initial));
      assert.ok(await section.locator('[data-comment-total]').isHidden());
      assert.equal(initial.progress, '100%');
      if (touch) assert.ok((await send.boundingBox()).height >= 43.9);
      const heightOfField = async () => (await message.boundingBox()).height;
      const two = await heightOfField();
      await nick.fill('南枝');
      await message.fill('一\n二\n三\n四');
      assert.ok(Math.abs((await heightOfField()) / two - 2) < .05);
      if (process.env.FALLBACK && width === 390) {
        await message.fill('我看见一颗星。'.repeat(10));
        const slider = page.locator('#reader-zoom');
        await slider.evaluate(node => { node.value = '60'; node.dispatchEvent(new Event('input')); });
        await page.waitForFunction(() => document.querySelector('textarea').clientHeight < 120);
        await slider.evaluate(node => { node.value = '100'; node.dispatchEvent(new Event('input')); });
        await page.waitForFunction(() => document.querySelector('textarea').clientHeight >= 130);
      }
      await message.fill('晴朗的夜空。\n'.repeat(12));
      assert.ok(Math.abs((await heightOfField()) / two - 3) < .05);
      assert.ok(await message.evaluate(el => el.scrollHeight > el.clientHeight));
      await message.fill('今晚也想慢一点。');
      assert.ok(Math.abs((await heightOfField()) - two) < 1);
      assert.equal(await length.textContent(), '8 / 2000');
      assert.equal(await section.locator('form').getAttribute('data-ready'), 'true');
      assert.deepEqual(await measure(), initial);
      await send.click();
      await page.waitForFunction(() => document.querySelector('[data-comment-status]').textContent.includes('重试'));
      assert.equal(await message.inputValue(), '今晚也想慢一点。');
      await message.press('Control+Enter');
      await section.locator('#comment-2').waitFor();
      assert.equal(sends, 2);
      assert.equal(await nick.inputValue(), '南枝');
      assert.equal(await message.inputValue(), '');
      assert.ok(await length.isHidden());
      assert.equal(await status.textContent(), '留言已提交。');
      assert.equal(await section.locator('[data-comment-total]').textContent(), '1 条');
      assert.equal(await message.getAttribute('placeholder'), '读到这里，想说点什么？');
      await nick.fill('w'.repeat(40));
      await message.fill('A'.repeat(2000));
      assert.equal(await length.textContent(), '2000 / 2000');
      await send.click();
      await section.locator('#comment-3').waitFor();
      assert.equal((await measure()).overflow, 0);
      assert.ok(await section.locator('li p').first().evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      failRead = true;
      await page.reload();
      const retry = section.getByRole('button', { name: '重试' });
      await retry.waitFor();
      failRead = false;
      await retry.click();
      await section.locator('#comment-3').waitFor();
      if (width === 390) {
        // Without the sky, the same form must work on the static article.
        await page.route('**/starry/index.json', route => route.abort());
        await page.reload();
        await page.locator('#static-article-fallback #comment-3').waitFor();
        assert.ok(await message.isVisible() && await send.isEnabled());
        await page.route('**/js/article-comments.js', route => route.abort());
        await page.reload();
        await page.waitForFunction(() => document.querySelector('[data-comment-status]')?.textContent.includes('无法加载'));
        assert.ok(await message.isHidden());
      }
      assert.deepEqual(errors, []);
      console.log('PASS', engine, width, height, zoom, 'empty, draft, retry, publish, long input, reload');
      await page.close();
    }
  } finally { await browser.close(); }
}
