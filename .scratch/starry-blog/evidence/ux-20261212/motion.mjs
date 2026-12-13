// Local, read-only motion and interruption checks. The two programmatic star
// activations intentionally reuse the same panel even when a star is off-screen.
import assert from 'node:assert/strict';
const { chromium, webkit } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.STARFIELD_TEST_URL || 'http://127.0.0.1:4175/';
const engine = process.env.ENGINE || 'chromium';
const browser = engine === 'webkit' ? await webkit.launch() : await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chromium' });
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const failures = [];
const check = (result, label, data = '') => {
  if (!result) failures.push(label);
  console.log(result ? 'PASS' : 'FAIL', label, data);
};
const errors = [];
async function newPage(width, height, reduce = false) {
  const mobile = width < 1000;
  const page = await browser.newPage({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile,
    reducedMotion: reduce ? 'reduce' : 'no-preference' });
  page.setDefaultTimeout(8500);
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/__preview/api/comment**', route => route.fulfill({ json: { errno: 0, data: [] } }));
  return page;
}
const ready = page => page.waitForFunction(() => document.body.classList.contains('starry-ready'));
const outside = page => page.waitForFunction(() => document.body.dataset.room === 'outside'
  && !document.body.dataset.arrival && document.querySelector('.star-target:not([hidden])'));
const settled = page => page.waitForFunction(() => !document.querySelector('#preview').hidden
  && document.querySelector('#read-button:enabled') && !document.querySelector('#preview').hasAttribute('aria-busy'));
const searchOpen = page => page.waitForFunction(() => {
  const search = document.querySelector('#star-search');
  return search.open && !search.dataset.motion;
});
const enter = async page => {
  await page.goto(base);
  await ready(page);
  await page.click('#room-thought');
  await outside(page);
};
const release = async gate => { gate.resolve(); await wait(240); };
try {
  const p = await newPage(1440, 900);
  const warmup = Promise.withResolvers();
  await p.route('**/interface-logo-*.webp*', async route => { await warmup.promise; await route.continue(); });
  await p.goto(base); await ready(p);
  await p.click('#room-thought'); await wait(150);
  check(await p.locator('body').getAttribute('data-room') === 'entering', 'decorative download does not block takeoff');
  await p.keyboard.press('Escape'); await wait(150);
  check(await p.locator('body').getAttribute('data-room') === 'outside', 'Escape completes entry immediately');
  await release(warmup); await outside(p);
  await p.click('#home'); await wait(200); await p.keyboard.press('Escape');
  await p.waitForFunction(() => document.body.dataset.room === 'inside');
  check(await p.evaluate(() => document.activeElement.id === 'window-entry' && document.querySelector('#world').inert), 'skipping the return restores the window');
  await p.keyboard.press('Enter'); await wait(200);
  await p.setViewportSize({ width: 1366, height: 768 });
  await p.emulateMedia({ reducedMotion: 'reduce' }); await outside(p);
  check(await p.evaluate(() => document.body.dataset.motion === 'soft' && !document.querySelector('#world').inert
    && !document.querySelector('#room-stage').getAnimations().length), 'a live motion change settles a resized flight');
  await p.emulateMedia({ reducedMotion: 'no-preference' });
  await p.waitForFunction(() => document.body.dataset.motion === 'full');
  await p.click('#search-entry');
  await p.keyboard.type('SLD-0006', { delay: 25 });
  await searchOpen(p);
  check(await p.inputValue('#search-query') === 'SLD-0006' && await p.locator('.search-result').count() === 1,
    'typing during the iris preserves the first character');
  await p.fill('#search-query', 'SLD-0006'); await p.press('#search-query', 'ArrowDown');
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => document.body.dataset.reading === 'opening');
  await p.keyboard.press('Escape'); await searchOpen(p);
  check(await p.evaluate(() => document.activeElement.matches('.search-result') && document.querySelector('#search-query').value === 'SLD-0006'
    && !document.querySelector('#reader').open), 'closing a half-open reader restores the selected search result');
  await p.fill('#search-query', '');
  const returnRow = p.locator('.search-result').nth(9);
  await returnRow.evaluate(row => row.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await returnRow.click();
  await p.waitForFunction(() => document.body.dataset.reading === 'open');
  await p.keyboard.press('Escape');
  await p.waitForFunction(() => document.querySelector('#star-search').open);
  check(await returnRow.evaluate(row => {
    const dialog = row.closest('dialog'), box = dialog.getBoundingClientRect(), item = row.getBoundingClientRect();
    return document.activeElement === row && !row.classList.contains('is-entering') && row.parentElement.scrollTop > 0
      && Math.abs(box.left + parseFloat(dialog.style.getPropertyValue('--iris-x')) - item.left - item.width / 2) < 2
      && Math.abs(box.top + parseFloat(dialog.style.getPropertyValue('--iris-y')) - item.top - item.height / 2) < 2;
  }), 'return opens at the visible row without replaying the list');
  await p.focus('#search-query'); await p.keyboard.type('S'); await searchOpen(p);
  check(await p.evaluate(() => document.activeElement.id === 'search-query' && document.activeElement.value === 'S'),
    'completing the return leaves a new query in focus');
  // Native search fields can consume Escape to clear a nonempty query.
  await p.fill('#search-query', '');
  await p.keyboard.press('Escape');
  await p.waitForFunction(() => !document.querySelector('#star-search').open);
  await p.click('#time-mode'); await wait(400);
  const jump = await p.evaluate(() => new Promise(resolve => {
    const point = () => [...document.querySelectorAll('.star-target:not([hidden])')].map(el => [el, parseFloat(el.style.left), parseFloat(el.style.top)]);
    const previous = point();
    document.querySelector('#relation-mode').click();
    requestAnimationFrame(() => resolve(previous.map(([el, x, y]) => Math.hypot(parseFloat(el.style.left) - x, parseFloat(el.style.top) - y))));
  }));
  check(jump.length && Math.max(...jump) < 12, 'a second mode change starts at the displayed star positions', jump);
  await wait(1450);
  await p.emulateMedia({ reducedMotion: 'reduce' }); await wait(200);
  const positions = () => p.evaluate(() => [...document.querySelectorAll('.star-target:not([hidden])')].map(el => el.style.left).join(','));
  const before = await positions();
  await p.keyboard.press('ArrowRight'); await wait(100);
  const after = await positions();
  await p.mouse.move(570, 480); await p.mouse.down(); await p.mouse.move(615, 480, { steps: 3 }); await p.mouse.up(); await wait(150);
  check(before !== after && after !== await positions(), 'a still sky wakes for keyboard and drag');
  await p.emulateMedia({ reducedMotion: 'no-preference' });
  await p.waitForFunction(() => document.body.dataset.motion === 'full');
  await p.locator('.star-target:not([hidden])').first().click();
  await p.waitForFunction(() => document.body.dataset.focus === 'approaching');
  await p.emulateMedia({ reducedMotion: 'reduce' }); await wait(120);
  check(await p.evaluate(() => document.body.dataset.focus === 'settled' &&
    !document.querySelector('#preview').hasAttribute('aria-busy')), 'live reduce finishes a selection without reversing the camera');
  await settled(p); await p.keyboard.press('Escape');
  await p.emulateMedia({ reducedMotion: 'no-preference' });
  await p.waitForFunction(() => document.body.dataset.motion === 'full');
  await p.click('#search-entry');
  await p.waitForFunction(() => document.querySelector('#star-search').dataset.motion === 'opening');
  await p.emulateMedia({ reducedMotion: 'reduce' }); await wait(120);
  check(await p.evaluate(() => {
    const chart = document.querySelector('#star-search');
    return chart.open && !chart.dataset.motion && chart.dataset.indexOpen === 'true' && chart.dataset.soft === 'true';
  }), 'live reduce finishes the iris with a usable index');
  await searchOpen(p);
  await p.emulateMedia({ reducedMotion: 'no-preference' });
  await p.waitForFunction(() => document.body.dataset.motion === 'full');
  await p.locator('.search-result').first().press('Enter');
  await p.waitForFunction(() => document.body.dataset.reading === 'opening');
  await p.emulateMedia({ reducedMotion: 'reduce' }); await wait(120);
  check(await p.evaluate(() => document.body.dataset.reading === 'open' && !document.querySelector('#reading-scroll').inert),
    'live reduce hands control to the reader');
  await p.close();
  for (const [width, height] of [[1440, 900], [390, 844], [844, 390], [320, 568]]) {
    console.log(engine, width, height);
    const page = await newPage(width, height, true);
    await enter(page);
    const panels = [];
    for (const i of [0, 1, 0]) {
      await page.locator('.star-target').nth(i).evaluate(el => el.click()); await settled(page);
      panels.push(await page.evaluate(() => {
        const star = document.querySelector('.star-target.is-selected'), box = star.getBoundingClientRect();
        return { visible: !star.hidden && box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight,
          title: document.querySelector('#preview-title').textContent, id: document.querySelector('#preview-id').dataset.displayId,
          date: document.querySelector('#preview-date').dateTime, x: +(box.left + box.width / 2).toFixed(1) };
      }));
    }
    check(panels.every(item => item.visible), 'first and repeated selections stay reachable', panels.map(item => item.x));
    check(panels[0].id !== panels[1].id && panels[0].id === panels[2].id && panels[0].date === panels[2].date
      && panels[0].title === panels[2].title, 'the ID and date return with the title');
    const chosen = page.locator('.star-target.is-selected');
    if (await chosen.isVisible()) {
      if (width < 1000) await chosen.tap(); else await chosen.click();
      await page.waitForFunction(() => document.body.dataset.reading === 'open');
      check(await page.locator('#reader-title').textContent() === panels[0].title, 'second click reads the chosen star');
    }
    await page.close();
  }
  const list = await newPage(1280, 800, true);
  await list.goto(base + 'archives/'); await ready(list);
  const links = list.locator('#collection-panel a[data-starry-article-id]');
  const slow = Promise.withResolvers();
  await list.route('**/starry/articles/*.json', async route => { await slow.promise; await route.continue(); }, { times: 1 });
  const wanted = await links.nth(1).getAttribute('data-starry-article-id');
  await links.first().click(); await links.nth(1).click();
  await list.waitForFunction(() => document.body.dataset.reading === 'open');
  await release(slow);
  check(await list.locator('#reading-content-slot article').getAttribute('data-starry-id') === wanted, 'late archive responses respect the last choice');
  await list.keyboard.press('Escape');
  await list.waitForFunction(() => document.querySelector('#collection-panel').open);
  check(await links.nth(1).evaluate(el => document.activeElement === el), 'closing the reader returns focus to the archive item');
  await list.close();
  check(!errors.length, 'no page errors', errors);
} finally { await browser.close(); }
assert.deepEqual(failures, []);
