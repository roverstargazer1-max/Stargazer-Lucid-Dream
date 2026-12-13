import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { JSDOM } from 'jsdom';
import { buildSync } from 'esbuild';
import { previewComments } from '../components/comments/preview.mjs';
import { createDomeProjector } from '../themes/stargazer-starfield/source/js/starfield/dome.js';
import { skyProjection } from '../themes/stargazer-starfield/source/js/starfield/camera-bounds.js';

const template = readFileSync('components/comments/thread.html', 'utf8');
const thread = 'components/comments/thread.js';
const meteors = 'themes/stargazer-starfield/source/js/starfield/comment-meteors.js';
const endpoint = '/__preview/api/comment';

function browser(t) {
  const dom = new JSDOM('<article data-starry-id="first">' + template + '</article><div id="sky"></div>',
    { url: 'http://localhost/', runScripts: 'outside-only' });
  t.after(() => dom.window.close());
  const win = dom.window;
  win.HTMLElement.prototype.scrollIntoView = function () { win.lastScroll = this; };
  const module = file => win.eval(buildSync({
    entryPoints: [file], bundle: true, format: 'iife', globalName: 'api', write: false,
  }).outputFiles[0].text + '\napi');
  return { win, section: win.document.querySelector('section'), module };
}

// Use the actual handler and SQLite store without needing a listening socket.
function fetchPreview(handler) {
  return async (url, options = {}) => {
    const req = Readable.from(options.body ? [Buffer.from(options.body)] : []);
    req.url = new URL(url, 'http://localhost').pathname + new URL(url, 'http://localhost').search;
    req.method = options.method || 'GET';
    req.headers = { host: 'localhost', origin: 'http://localhost', 'content-type': 'application/json' };
    let status, result;
    await handler(req, {
      writeHead(value) { status = value; },
      end(body) { result = JSON.parse(body); },
    });
    return { ok: status < 400, status, json: async () => result };
  };
}
const flush = () => new Promise(resolve => setImmediate(resolve));

test('guest comments survive remount, independent visitors and reopening the SQLite preview store', async t => {
  const folder = mkdtempSync(path.join(tmpdir(), 'starry-comments-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const filename = path.join(folder, 'comments.sqlite');
  const first = browser(t);
  first.win.fetch = fetchPreview(previewComments(filename));
  const unmount = first.module(thread).mountComments(first.section, endpoint);
  await flush();
  const form = first.section.querySelector('form');
  form.elements.nick.value = '夜航';
  form.elements.comment.value = '第一颗 <b>星</b>！';
  form.requestSubmit();
  await flush();
  assert.equal(first.section.querySelector('li p').textContent, '第一颗 <b>星</b>！');
  const anchor = first.section.querySelector('li').id;
  unmount();

  const other = browser(t);
  other.win.fetch = fetchPreview(previewComments(filename));
  const ui = other.module(thread);
  ui.mountComments(other.section, endpoint, anchor);
  await flush();
  assert.equal(other.win.lastScroll.id, anchor);
  assert.equal(other.win.document.activeElement.id, anchor);
  assert.equal(other.section.querySelectorAll('li b').length, 0);
  assert.equal((await ui.meteorComments(endpoint, [{ id: 'first' }]))[0].id, anchor.slice(8));
  const empty = await other.win.fetch(endpoint + '?path=second');
  assert.equal((await empty.json()).data.count, 0);
  const rejected = await other.win.fetch(endpoint, { method: 'POST', body: JSON.stringify({ url: 'first', nick: ' ', comment: '留言' }) });
  assert.equal(rejected.status, 400);
});

test('deep links locate older comments across pages and handle a removed target', async t => {
  const { win, section, module } = browser(t);
  win.fetch = fetchPreview(previewComments(':memory:'));
  let first;
  for (let i = 0; i < 22; i++) {
    const res = await win.fetch(endpoint, { method: 'POST', body: JSON.stringify({ url: 'first', nick: '读者', comment: '留言 ' + i }) });
    if (!i) first = (await res.json()).data.objectId;
  }
  const ui = module(thread);
  const unmount = ui.mountComments(section, endpoint, 'comment-' + first);
  await flush();
  assert.equal(win.lastScroll.id, 'comment-' + first);
  assert.equal(section.querySelectorAll('li').length, 22);
  unmount();
  ui.mountComments(section, endpoint, 'comment-deleted');
  await flush();
  assert.match(section.querySelector('.comment-list-status').textContent, /已不可见/);
});

test('comment meteors fade along varied sky paths, follow the camera and retain their comment links', async t => {
  const { win, module } = browser(t);
  const layer = win.document.querySelector('#sky');
  layer.dataset.speed = 40;
  let task, target, now = 0, random = .6;
  win.setTimeout = callback => { task = callback; return 1; };
  win.clearTimeout = () => { task = null; };
  win.Math.random = () => random;
  win.performance.now = () => now;
  const width = 1024, height = 768;
  const camera = { x: 0, y: 0, z: 0, yaw: 0, pitch: .55, zoom: 1 };
  const settings = skyProjection(width, height);
  const head = button => [parseFloat(button.style.left), parseFloat(button.style.top)];
  const glints = [];
  const ctx = {
    save() {}, restore() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, fill() {},
    createLinearGradient: () => ({ addColorStop() {} }),
    arc(x, y, radius) { glints.push({ x, y, radius, opacity: this.globalAlpha }); },
  };
  const rows = [{ articleId: 'first', id: 'abc', excerpt: '云层很漂亮' }];
  const { setActive, paint } = module(meteors).createCommentMeteors({
    layer, articles: [{ id: 'first', title: '第一篇' }], getSelected: () => null,
    getScene: () => ({ camera, width, height, settings }),
    isSoft: () => false, loadModule: async () => ({ meteorComments: async () => rows }),
    open: (article, anchor) => { target = [article.id, anchor]; },
  });
  function frame(view = camera) {
    glints.length = 0;
    paint(ctx, now, createDomeProjector(view, skyProjection(width, height, view.zoom)), width, height);
    return glints.at(-1);
  }
  function pointerClick(element, pointerType = 'mouse') {
    const down = new win.MouseEvent('pointerdown', { bubbles: true, cancelable: true });
    Object.defineProperty(down, 'pointerType', { value: pointerType });
    element.dispatchEvent(down);
    element.dispatchEvent(new win.MouseEvent('click', { bubbles: true, detail: 1 }));
    return down.defaultPrevented;
  }
  setActive(true);
  assert.equal(task, undefined, 'An unconfigured production service never schedules an invitation');
  layer.dataset.api = endpoint;
  setActive(true);
  await task();
  const star = layer.querySelector('button');
  assert.equal(frame(), undefined);
  assert.ok(star.hidden);
  now = 500;
  const rising = frame();
  assert.ok(rising.opacity > 0 && rising.opacity < 1);
  now = 2400;
  const peak = frame();
  assert.ok(peak.opacity > rising.opacity);
  assert.ok(peak.radius < 1.5);
  const beforePan = head(star);
  assert.deepEqual(beforePan, [peak.x, peak.y]);
  frame({ ...camera, yaw: .15 });
  assert.ok(head(star)[0] < beforePan[0] - 70);
  frame({ ...camera, pitch: .65, zoom: 1.6 });
  assert.ok(Math.abs(head(star)[1] - beforePan[1]) > 40);
  frame({ ...camera, yaw: Math.PI });
  assert.ok(star.hidden);
  frame();
  assert.deepEqual(head(star), beforePan);

  star.dispatchEvent(new win.Event('pointerenter'));
  assert.match(star.textContent, /第一篇云层很漂亮/);
  now += 400;
  frame();
  assert.deepEqual(head(star), beforePan);
  const suppressedFocus = pointerClick(star);
  assert.equal(target, undefined, 'a click on the meteor itself does not open a comment');
  assert.ok(suppressedFocus, 'a mouse press on the meteor must not focus it');
  star.dispatchEvent(new win.MouseEvent('pointerleave', { relatedTarget: star.querySelector('.meteor-note') }));
  assert.ok(star.classList.contains('is-caught'), 'crossing from the star into its card keeps the preview open');
  star.dispatchEvent(new win.Event('pointerleave'));
  now += 400;
  frame();
  assert.ok(!star.classList.contains('is-caught'));
  assert.notDeepEqual(head(star), beforePan);
  star.dispatchEvent(new win.Event('pointerenter'));
  pointerClick(star.querySelector('.meteor-note strong'));
  assert.deepEqual(target, ['first', 'comment-abc']);
  setActive(false);

  random = .8;
  setActive(true);
  await task();
  const touchStar = layer.querySelector('button');
  now += 2400;
  frame();
  assert.ok(Math.hypot(head(touchStar)[0] - beforePan[0], head(touchStar)[1] - beforePan[1]) > 80);
  target = null;
  pointerClick(touchStar, 'touch');
  assert.equal(target, null);
  assert.ok(touchStar.classList.contains('is-caught'));
  pointerClick(touchStar, 'touch');
  assert.deepEqual(target, ['first', 'comment-abc']);
  setActive(false);
  assert.equal(layer.children.length, 0);
  assert.equal(task, null);

  rows.length = 0;
  win.document.dispatchEvent(new win.Event('starry:comments-changed'));
  setActive(true);
  await task();
  const invitation = layer.querySelector('button');
  const born = now;
  now += 2400;
  frame();
  target = null;
  invitation.dispatchEvent(new win.Event('pointerenter'));
  pointerClick(invitation);
  invitation.dispatchEvent(new win.Event('pointerleave'));
  assert.equal(target, null);
  assert.ok(!invitation.classList.contains('is-caught'), 'clicking an invitation meteor cannot pin it');
  invitation.click();
  assert.equal(target, null);
  assert.equal(invitation.textContent, '试试评论吗？');
  pointerClick(invitation.querySelector('.meteor-note'));
  assert.deepEqual(target, ['first', 'article-comments']);

  setActive(false);
  now = born;
  setActive(true);
  await task();
  let fading;
  for (now = born + 2400; now < born + 20000 && layer.children.length; now += 100) {
    const opacity = frame()?.opacity;
    if (opacity > 0 && opacity < .08) fading = opacity;
  }
  assert.ok(fading, 'the light fades nearly to zero before the hit target is removed');
  assert.equal(layer.children.length, 0);
});

test('the reader updates the empty prompt, character count and send state across history and submission', async t => {
  const { win, section, module } = browser(t);
  const counter = win.document.createElement('span');
  counter.setAttribute('data-comment-length', '');
  section.querySelector('.comment-heading').append(counter);
  const form = section.querySelector('form');
  const { nick, comment } = form.elements;
  const total = section.querySelector('[data-comment-total]');
  const status = section.querySelector('.comment-list-status');
  const rows = [];
  win.fetch = async (url, options) => {
    if (options.method === 'POST') {
      rows.push({ ...JSON.parse(options.body), objectId: '1' });
      return { ok: true, json: async () => ({ data: { status: 'approved' } }) };
    }
    return { ok: true, json: async () => ({ data: { data: rows, count: rows.length, totalPages: rows.length } }) };
  };
  const { mountComments } = module(thread);
  const leave = mountComments(section, endpoint);
  await flush();
  assert.equal(comment.placeholder, '写下第一条留言…');
  assert.ok(total.hidden && status.classList.contains('sr-only'));
  const type = (field, value) => {
    field.value = value;
    field.dispatchEvent(new win.Event('input', { bubbles: true }));
  };
  type(comment, '夜航🌙');
  assert.equal(counter.textContent, '4 / 2000', 'The count uses the same units as textarea.maxLength');
  type(nick, '  ');
  assert.equal(form.dataset.ready, 'false');
  type(nick, '南枝');
  assert.equal(form.dataset.ready, 'true');
  leave();
  type(comment, '星光');
  assert.equal(counter.textContent, '4 / 2000', 'No listeners after unmount');
  t.after(mountComments(section, endpoint, '', { restore: true }));
  assert.equal(counter.textContent, '2 / 2000');
  form.requestSubmit();
  await flush();
  assert.equal(counter.textContent, '');
  assert.equal(form.dataset.ready, 'false');
  assert.equal(nick.value, '南枝');
  assert.equal(comment.placeholder, '读到这里，想说点什么？');
  assert.equal(total.textContent, '1 条');
  assert.ok(!total.hidden && !status.classList.contains('sr-only'));
});

test('a slow list cannot block sending, replace a newer list or clear the next draft', async t => {
  const { win, section, module } = browser(t);
  const form = section.querySelector('form');
  const answer = data => ({ ok: true, json: async () => ({ data }) });
  const delayedList = Promise.withResolvers(), delayedSave = Promise.withResolvers();
  let reads = 0, sends = 0;
  win.fetch = async (url, options) => {
    if (options.method === 'POST') { sends++; return delayedSave.promise; }
    if (++reads === 1) return delayedList.promise;
    return answer({ data: [{ objectId: 'latest', nick: '夜航', comment: '第一颗星' }], count: 1, totalPages: 1 });
  };
  const unmount = module(thread).mountComments(section, endpoint);
  t.after(unmount);
  assert.equal(form.querySelector('button').disabled, false);
  form.elements.nick.value = '夜航';
  form.elements.comment.value = '第一颗星';
  form.requestSubmit();
  form.requestSubmit();
  assert.equal(sends, 1);
  form.elements.comment.value = '第二颗星';
  delayedSave.resolve(answer({ status: 'approved' }));
  await flush();
  delayedList.resolve(answer({ data: [], count: 0, totalPages: 0 }));
  await flush();
  assert.equal(form.elements.comment.value, '第二颗星');
  assert.equal(section.querySelector('li p')?.textContent, '第一颗星');
  assert.equal(form.querySelector('button').disabled, false);
});

test('a late comment link never steals focus while the visitor writes', async t => {
  const { win, section, module } = browser(t);
  const pending = Promise.withResolvers();
  win.fetch = async () => pending.promise;
  const unmount = module(thread).mountComments(section, endpoint, 'comment-early');
  t.after(unmount);
  const field = section.querySelector('textarea');
  field.focus();
  pending.resolve({ ok: true, json: async () => ({
    data: { data: [{ objectId: 'early', nick: '星', comment: '正文' }], count: 1, totalPages: 1 },
  }) });
  await flush();
  assert.equal(win.document.activeElement, field);
  assert.equal(section.querySelector('li')?.id, 'comment-early');
});

test('failed sends preserve text and can be retried with a shortcut outside IME composition', async t => {
  const { win, section, module } = browser(t);
  const form = section.querySelector('form');
  const field = form.elements.comment;
  let sent = 0;
  win.fetch = async (url, options) => {
    if (options.method === 'POST' && ++sent === 1) throw new TypeError('Failed to fetch');
    const data = options.method === 'POST' ? { status: 'waiting' } : { data: [], count: 0, totalPages: 0 };
    return { ok: true, json: async () => ({ data }) };
  };
  t.after(module(thread).mountComments(section, endpoint));
  await flush();
  form.elements.nick.value = '访客';
  field.value = '我还在这里';
  const press = init => field.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, ...init }));
  press({});
  press({ ctrlKey: true, isComposing: true });
  press({ metaKey: true, repeat: true });
  assert.equal(sent, 0);
  press({ ctrlKey: true });
  await flush();
  assert.equal(sent, 1);
  assert.equal(field.value, '我还在这里');
  assert.match(section.querySelector('[data-comment-status]').textContent, /重试/);
  press({ metaKey: true });
  await flush();
  assert.equal(sent, 2);
  assert.equal(field.value, '');
  assert.match(section.querySelector('[data-comment-status]').textContent, /等待审核/);
});

test('a stationary meteor sleeps between fades, pauses on focus and releases its wake timer', async t => {
  const { win, module } = browser(t);
  const layer = win.document.querySelector('#sky');
  layer.dataset.api = endpoint;
  const timers = new Map();
  let now = 0, wakes = 0;
  win.setTimeout = (fn, ms) => { timers.set(fn, ms); return fn; };
  win.clearTimeout = fn => timers.delete(fn);
  win.performance.now = () => now;
  const width = 900, height = 700;
  const camera = { x: 0, y: 0, z: 0, yaw: 0, pitch: .55, zoom: 1 };
  const settings = skyProjection(width, height);
  const sky = module(meteors).createCommentMeteors({
    layer, articles: [{ id: 'first', title: '第一篇' }], getSelected: () => null,
    getScene: () => ({ camera, width, height, settings }), isSoft: () => true,
    loadModule: async () => ({ meteorComments: async () => [] }), onAnimate: () => wakes++,
  });
  const ctx = { save() {}, restore() {}, beginPath() {}, arc() {}, fill() {} };
  const frame = () => sky.paint(ctx, now, createDomeProjector(camera, settings), width, height);
  sky.setActive(true);
  const [spawn] = timers.keys();
  timers.delete(spawn);
  await spawn();
  assert.equal(sky.animating, true);
  assert.equal(wakes, 1);
  now = 2000;
  frame();
  assert.equal(sky.animating, false);
  assert.equal(timers.size, 2);
  const button = layer.querySelector('button');
  button.dispatchEvent(new win.Event('pointerenter'));
  now += 10000;
  frame();
  assert.equal(timers.size, 1);
  button.dispatchEvent(new win.Event('pointerleave'));
  frame();
  const fade = [...timers.keys()].find(fn => timers.get(fn) === 10300);
  assert.ok(fade, 'holding the light must preserve its remaining lifetime');
  now += timers.get(fade);
  timers.delete(fade);
  fade();
  assert.equal(sky.animating, true);
  assert.equal(wakes, 4);
  frame();
  now += 1800;
  frame();
  assert.equal(sky.animating, false);
  assert.ok(!button.isConnected);
  sky.setActive(false);
  assert.equal(timers.size, 0);
});

test('history keeps the loaded comment pages and normal visits still refresh them', async t => {
  const { win, section, module } = browser(t);
  const ui = module(thread);
  const pages = [];
  win.fetch = async url => {
    const page = Number(url.searchParams.get('page'));
    pages.push(page);
    const data = [{ objectId: String(page), nick: '南枝', comment: '第 ' + page + ' 页' }];
    return { ok: true, json: async () => ({ data: { data, count: 3, totalPages: 3 } }) };
  };
  const leave = ui.mountComments(section, endpoint);
  const more = section.querySelector('[data-comment-more]');
  await flush();
  more.click();
  await flush();
  const second = section.querySelector('#comment-2');
  assert.ok(second);
  leave();
  const leaveAgain = ui.mountComments(section, endpoint, '', { restore: true });
  await flush();
  assert.equal(section.querySelector('#comment-2'), second, 'the reader anchor must stay connected');
  assert.deepEqual(pages, [1, 2]);
  more.click();
  await flush();
  assert.deepEqual(pages, [1, 2, 3]);
  assert.equal(more.hidden, true);
  leaveAgain();
  t.after(ui.mountComments(section, endpoint));
  await flush();
  assert.deepEqual(pages, [1, 2, 3, 1]);
  assert.equal(section.querySelectorAll('li').length, 1);
});

test('Back keeps the empty or unavailable notice mounted and the next fresh visit can recheck', async t => {
  const { win, section, module } = browser(t);
  const ui = module(thread);
  let reads = 0;
  win.fetch = async () => {
    reads++;
    return { ok: true, json: async () => ({ data: { data: [], count: 0, totalPages: 0 } }) };
  };
  const leave = ui.mountComments(section, endpoint);
  await flush();
  const listStatus = section.querySelector('.comment-list-status');
  assert.equal(listStatus.textContent, '还没有评论。');
  const empty = listStatus.firstChild;
  leave();
  const leaveAgain = ui.mountComments(section, endpoint, '', { restore: true });
  assert.equal(listStatus.firstChild, empty);
  assert.equal(reads, 1);
  leaveAgain();
  const fresh = ui.mountComments(section, endpoint);
  await flush();
  assert.equal(reads, 2);
  fresh();
  const disabled = ui.mountComments(section, '');
  const notice = section.querySelector('[data-comment-status]').firstChild;
  assert.equal(notice.textContent, '评论服务尚未开放。');
  disabled();
  t.after(ui.mountComments(section, '', '', { restore: true }));
  assert.equal(section.querySelector('[data-comment-status]').firstChild, notice);
  assert.equal(reads, 2);
});

test('keyboard pagination focuses the first new comment unless the visitor has moved on', async t => {
  const { win, section, module } = browser(t);
  const pending = Promise.withResolvers();
  win.fetch = async url => {
    const page = Number(url.searchParams.get('page'));
    if (page === 3) await pending.promise;
    const data = [{ objectId: String(page), nick: '泊舟', comment: String(page) }];
    return { ok: true, json: async () => ({ data: { data, count: 3, totalPages: 3 } }) };
  };
  t.after(module(thread).mountComments(section, endpoint));
  const more = section.querySelector('[data-comment-more]');
  await flush();
  more.focus();
  more.click();
  await flush();
  assert.equal(win.document.activeElement.id, 'comment-2');
  more.focus();
  more.click();
  const field = section.querySelector('textarea');
  field.focus();
  pending.resolve();
  await flush();
  assert.ok(section.querySelector('#comment-3'));
  assert.equal(win.document.activeElement, field);
  assert.equal(win.lastScroll.id, 'comment-2');
});
