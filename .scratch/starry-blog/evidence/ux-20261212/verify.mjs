// With a local dual-theme preview, run PLAYWRIGHT_MODULE=<path> node verify.mjs.
// All comment exchanges are stubbed. Nothing is sent to a comment service.
import assert from 'node:assert/strict';
const { chromium, webkit } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.STARFIELD_TEST_URL || 'http://127.0.0.1:4175/';
const engine = process.env.ENGINE || 'chromium';
const browser = engine === 'webkit' ? await webkit.launch() : await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chromium' });
const article = '2026/10/24/设计思路与灵感/';
const failed = [];
const check = (ok, msg, state = '') => {
  if (!ok) failed.push(msg);
  console.log(ok ? 'PASS' : 'FAIL', msg, state);
};
const openReader = page => page.waitForFunction(() => document.body.dataset.reading === 'open');
const openSearch = page => page.waitForFunction(() => {
  const dialog = document.querySelector('#star-search');
  return dialog.open && !dialog.dataset.motion;
});
const enterSky = async page => {
  await page.waitForFunction(() => document.body.classList.contains('starry-ready'));
  await page.locator('#room-thought').click();
  await page.waitForFunction(() => document.body.dataset.room === 'outside' && !document.body.dataset.arrival);
};
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
try {
  for (const mobile of [false, true]) {
    console.log(engine, mobile ? '390 × 844' : '1440 × 900');
    const page = await browser.newPage({ viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
      reducedMotion: 'reduce', hasTouch: mobile, isMobile: mobile });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(7500);
    let posts = 0, longThread = false;
    const loadedPages = [];
    await page.route('**/__preview/api/comment**', async route => {
      const posting = route.request().method() === 'POST';
      if (posting) posts++;
      const n = Number(new URL(route.request().url()).searchParams.get('page'));
      if (!posting && longThread && n) {
        loadedPages.push(n);
        const data = Array.from({ length: 20 }, (_, i) => ({
          objectId: i + 1 + (n - 1) * 20, nick: '落叶', comment: '窗外的云，空中的星。'.repeat(4),
        }));
        await route.fulfill({ json: { errno: 0, data: { data, totalPages: 2, count: 40 } } });
        return;
      }
      const rows = posts ? [{ objectId: 'one', nick: '访客', comment: '窗外' }] : [];
      const data = posting ? { status: 'approved' } : route.request().url().includes('type=recent') ? [] : { data: rows, totalPages: rows.length, count: rows.length };
      await route.fulfill({ json: { data, errno: 0 } });
    });
    await page.goto(base + article);
    await openReader(page);
    await page.evaluate(() => document.fonts.ready);
    const scroll = page.locator('#reading-scroll');
    const position = () => scroll.evaluate(node => node.scrollTop);
    const focus = () => page.evaluate(() => document.activeElement.id || document.activeElement.className);
    const click = selector => mobile ? page.locator(selector).first().tap() : page.locator(selector).first().click();
    const press = key => page.keyboard.press(key);
    check(await focus() === 'reader' && !await scroll.evaluate(el => el.matches(':focus-visible')),
      'opening an article does not select the entire scroll area');
    if (!mobile) {
      await press('PageDown'); await delay(460);
      check(await position() > 0 && await scroll.evaluate(el => el.matches(':focus-visible')),
        'PageDown immediately scrolls and identifies the keyboard target', await focus());
    } else {
      const paragraph = page.locator('#reader-content p').filter({ hasText: '主页是一张屋内的插画' }).first();
      await paragraph.evaluate(node => node.scrollIntoView({ block: 'center' }));
      await delay(420);
      for (const [width, height] of [[844, 390], [390, 844]]) {
        await page.setViewportSize({ width, height }); await delay(400);
        const offset = await paragraph.evaluate(node => {
          const box = node.getBoundingClientRect(), viewport = document.querySelector('#reading-scroll').getBoundingClientRect();
          return box.top + box.height / 2 - viewport.top - viewport.height / 2;
        });
        check(Math.abs(offset) < 6, 'rotation keeps the same paragraph at the center', { width, offset });
      }
    }
    const next = page.locator('.article-pagination-next');
    await next.scrollIntoViewIfNeeded();
    await delay(220);
    const from = await position();
    await next.click();
    await page.waitForFunction(() => document.querySelector('#reader-title')?.textContent.includes('功效主义'));
    await openReader(page);
    check(await position() === 0, 'a new article begins at the top');
    await scroll.evaluate(node => { node.scrollTop = 1250; });
    await delay(180);
    const to = await position();
    await page.goBack();
    await page.waitForFunction(() => document.querySelector('#reader-title')?.textContent.includes('设计思路'));
    await openReader(page); await delay(100);
    const back = await position();
    check(from > 500 && Math.abs(back - from) < 5, 'Back returns to the previous reading position', { from, back });
    await page.goForward();
    await page.waitForFunction(() => document.querySelector('#reader-title')?.textContent.includes('功效主义'));
    await openReader(page); await delay(100);
    const forward = await position();
    check(Math.abs(forward - to) < 5, 'Forward restores this visit only', { to, forward });
    await page.goto(base);
    await enterSky(page);
    check(await page.locator('body').getAttribute('data-motion') === 'soft', 'system motion preference controls the scene');
    if (!mobile) {
      const star = page.locator('.star-target:visible').first();
      await star.focus(); await press('Enter');
      await page.waitForFunction(() => document.querySelector('#read-button').matches(':enabled') && !document.querySelector('#preview').hidden);
      check(await focus() === 'read-button', 'keyboard star reaches READ', await focus());
      await page.locator('#read-button').focus(); await press('Escape'); await delay(100);
      check(await page.locator('#preview').isHidden(), 'Escape from the observation controls cancels selection');
      if (await page.locator('#preview').isVisible()) await click('#deselect');
    }
    await click('#search-entry'); await openSearch(page);
    const query = page.locator('#search-query');
    await query.fill('SLD-0001 · 1.0');
    await delay(220);
    check(await page.locator('.search-result').count() === 1, 'a pasted display ID survives a changed magnitude');
    await query.fill('SLD-0002'); await delay(150);
    await press('ArrowDown');
    check(String(await focus()).includes('search-result'), 'ArrowDown reaches the first match');
    if (String(await focus()).includes('search-result')) {
      await press('ArrowUp');
      check(await focus() === 'search-query', 'ArrowUp returns to the query');
    }
    const gate = Promise.withResolvers();
    await page.route('**/starry/articles/*.json', async route => { await gate.promise; await route.continue(); }, { times: 1 });
    await click('.search-result');
    await page.waitForFunction(() => document.querySelector('#star-search').hasAttribute('aria-busy'));
    await press('Escape');
    await delay(600);
    check(!await page.locator('#star-search').isVisible(), 'a pending article does not trap the search dialog');
    gate.resolve(); await delay(750);
    check(!await page.locator('#reader').isVisible(), 'a cancelled search cannot open an article later');
    longThread = true;
    await click('#search-entry'); await openSearch(page);
    await query.fill('SLD-0006'); await click('.search-result'); await openReader(page);
    check(await focus() === 'reader' && !await scroll.evaluate(el => el.matches(':focus-visible')),
      'click and touch do not paint a keyboard outline around the sheet');
    await press('ArrowDown'); await delay(200);
    check(await focus() === 'reading-scroll' && await position() === 40, 'the first arrow advances a single step');
    await scroll.evaluate(node => { node.scrollTop = node.scrollHeight; });
    if (mobile) await click('[data-comment-more]');
    else {
      const more = page.locator('[data-comment-more]');
      await more.waitFor({ state: 'visible' });
      await more.press('Enter');
      await page.locator('#comment-21').waitFor();
      check(await focus() === 'comment-21', 'keyboard pagination goes to the first newly loaded comment');
    }
    const older = page.locator('#comment-33');
    await older.evaluate(node => node.scrollIntoView({ block: 'center' }));
    await delay(180);
    const y = (await older.boundingBox()).y;
    await click('#close-reader'); await openSearch(page);
    await page.goForward(); await openReader(page); await delay(250);
    check(await older.count() && Math.abs((await older.boundingBox()).y - y) < 5 &&
      loadedPages.join() === '1,2', 'history preserves both comment pages and the reading anchor', loadedPages);
    longThread = false;
    await page.goto(base + article + '#article-comments');
    assert.equal(await page.getAttribute('#comment-sky', 'data-api'), '/__preview/api/comment',
      'only exercise submission against the intercepted local preview endpoint');
    await page.waitForFunction(() => document.activeElement.matches('#article-comments [name="nick"]'));
    const text = page.locator('.comment-form textarea');
    await page.locator('.comment-form input').fill('访客');
    await text.fill('窗外');
    await text.press('ArrowLeft'); await text.press('Space');
    check(await text.inputValue() === '窗 外', 'editing keys stay inside the comment field');
    await text.fill('窗外'); await text.press('Control+Enter');
    await delay(250);
    check(posts === 1 && await text.inputValue() === '', 'a shortcut sends exactly once in the local stub');
    await text.fill('未完成的下一条');
    await page.locator('.article-pagination-next').click();
    await page.waitForFunction(() => document.querySelector('#reader-title')?.textContent.includes('功效主义'));
    await openReader(page);
    check(await text.inputValue() === '', 'another article has a separate comment field');
    await page.goBack();
    await page.waitForFunction(() => document.querySelector('#reader-title')?.textContent.includes('设计思路'));
    await openReader(page);
    check(await text.inputValue() === '未完成的下一条', 'Back restores the unsent draft');
    await click('#close-reader');
    await page.waitForFunction(() => !document.querySelector('#reader').open);
    // A transiently empty notice clamps the restored scroll offset in WebKit.
    // Exercise actual full-motion layout as well as an empty local service.
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    for (const state of ['filled', 'empty', 'closed']) {
      if (state === 'empty') posts = 0;
      if (state === 'closed') {
        await page.route('**/2026/05/14/**', async route => {
          const response = await route.fetch();
          const body = (await response.text()).replace('data-api="/__preview/api/comment"', 'data-api=""');
          await route.fulfill({ response, body });
        }, { times: 1 });
      }
      await page.goto(base + '2026/05/14/慢/');
      await openReader(page);
      await page.evaluate(() => document.fonts.ready);
      await scroll.evaluate(el => { el.scrollTop = el.scrollHeight; });
      await page.waitForFunction(mode => mode === 'filled' ? document.querySelector('.comment-list li')
        : mode === 'empty' ? document.querySelector('.comment-list-status')?.textContent.includes('还没有')
        : document.querySelector('.comment-feedback')?.textContent.includes('尚未开放'), state);
      await scroll.evaluate(el => { el.scrollTop = el.scrollHeight; });
      await delay(200);
      await click('.article-pagination-next');
      await page.waitForFunction(() => document.querySelector('#reader-title').textContent !== '慢');
      await openReader(page); await delay(200);
      await page.goBack();
      await page.waitForFunction(() => document.querySelector('#reader-title').textContent === '慢');
      await openReader(page); await delay(350);
      const gap = await scroll.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop);
      check(Math.abs(gap) < 2, 'Back stays at the bottom with comments ' + state, { gap });
    }
    check(errors.length === 0, 'no unhandled page errors', errors);
    await page.close();
  }
} finally { await browser.close(); }
assert.deepEqual(failed, []);
