// Waline supplies rendered markup. Only detached template text reaches either UI.
function commentText(markup) {
  const template = document.createElement('template');
  template.innerHTML = String(markup || '');
  for (const node of template.content.querySelectorAll('script, style')) node.remove();
  for (const node of template.content.querySelectorAll('br, p')) node.append('\n');
  return template.content.textContent.trim();
}

async function request(api, query, options = {}) {
  const url = new URL(api, location.href);
  url.search = new URLSearchParams({ lang: 'zh-CN', ...query }).toString();
  const controller = new AbortController();
  const cancel = () => controller.abort();
  options.signal?.addEventListener('abort', cancel, { once: true });
  if (options.signal?.aborted) cancel();
  const timer = setTimeout(() => controller.abort(new DOMException('评论请求超时', 'TimeoutError')), 10000);
  try {
    const response = await fetch(url, { cache: 'no-store', credentials: 'omit', ...options, signal: controller.signal });
    const result = await response.json();
    if (!response.ok || result.errno) throw new Error(result.errmsg || '评论服务暂时不可用。');
    return result.data;
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', cancel);
  }
}

// A small recent feed is one request. For a larger site, also draw a page
// from a random article so older comments stay discoverable without a full crawl.
export async function meteorComments(api, articles, signal) {
  const rows = await request(api, { type: 'recent', count: 50 }, { signal });
  if (rows.length >= 50 && articles.length) {
    const article = articles[Math.floor(Math.random() * articles.length)];
    const query = { path: article.id, pageSize: 20, sortBy: 'insertedAt_desc' };
    let sample = await request(api, { ...query, page: 1 }, { signal });
    const page = 1 + Math.floor(Math.random() * sample.totalPages);
    if (page > 1) sample = await request(api, { ...query, page }, { signal });
    for (const row of sample.data) rows.push(row, ...(row.children || []));
  }
  return [...new Map(rows.map(row => [String(row.objectId), {
    id: String(row.objectId), articleId: row.url, excerpt: commentText(row.comment),
  }])).values()].filter(row => row.excerpt);
}

// The article loader reuses DOM nodes. Keep the exact list and pagination
// cursor on history traversal so a restored reading anchor stays connected.
const savedThreads = new WeakMap();

// The ruled paper in the reader exposes a counter. Kira uses a plain form.
function setupPaperDraft(form, counter, signal) {
  const { comment, nick } = form.elements;
  const nativeSize = window.CSS?.supports('field-sizing', 'content');
  function resize() {
    const top = comment.scrollTop;
    comment.style.height = 'auto';
    comment.style.height = comment.scrollHeight + 'px';
    if (top) comment.scrollTop = top;
  }
  function refresh(event) {
    const ready = String(Boolean(comment.value.trim() && nick.value.trim()));
    if (form.dataset.ready !== ready) form.dataset.ready = ready;
    if (event?.target === nick) return;
    const length = comment.value.length;
    const text = length ? length + ' / ' + comment.maxLength : '';
    if (counter.textContent !== text) counter.textContent = text;
    if (!nativeSize) resize();
  }
  form.addEventListener('input', refresh, { signal });
  if (!nativeSize && window.ResizeObserver) {
    // Changing the reader scale can rewrap a draft without resizing the window.
    let width, frame;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width === width) return;
      width = entry.contentRect.width;
      // Changing height in the same observation pass can loop in WebKit.
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(resize);
    });
    observer.observe(form);
    signal.addEventListener('abort', () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    }, { once: true });
  }
  refresh();
  return refresh;
}

export function mountComments(section, api, anchor = '', { restore = false } = {}) {
  const articleId = section.closest('[data-starry-id]').dataset.starryId;
  const form = section.querySelector('form');
  const submit = form.querySelector('button');
  const status = section.querySelector('[data-comment-status]');
  const total = section.querySelector('[data-comment-total]');
  const list = section.querySelector('ol');
  const listStatus = section.querySelector('.comment-list-status');
  const more = section.querySelector('[data-comment-more]');
  const counter = section.querySelector('[data-comment-length]');
  const controller = new AbortController();
  const { signal } = controller;
  const saved = restore && !anchor && savedThreads.get(section);
  const resume = saved && saved.api === api && saved.articleId === articleId;
  savedThreads.delete(section);
  let page = resume ? saved.page : 0;
  let listRequest;
  let retryFirstPage = false;
  let pendingAnchor = anchor;
  let focusNewPage = false;
  let observer;
  const displayed = resume ? saved.displayed : new Set();
  if (counter) form.hidden = !api;
  const refreshDraft = counter && api ? setupPaperDraft(form, counter, signal) : null;

  function updateControls() {
    const sending = form.dataset.sending === 'true';
    submit.disabled = !api || sending;
    more.disabled = sending || Boolean(listRequest);
    form.setAttribute('aria-busy', String(sending));
    list.setAttribute('aria-busy', String(Boolean(listRequest)));
  }

  function reveal(element, block = 'center') {
    element.scrollIntoView({ block });
    element.focus({ preventScroll: true });
  }

  function append(row) {
    const id = String(row.objectId);
    if (displayed.has(id)) return;
    displayed.add(id);
    const item = document.createElement('li');
    item.id = 'comment-' + id;
    item.tabIndex = -1;
    const byline = document.createElement('header');
    const name = document.createElement('strong');
    name.textContent = row.nick;
    const date = document.createElement('time');
    const timestamp = new Date(row.insertedAt);
    if (Number.isFinite(timestamp.getTime())) {
      date.dateTime = timestamp.toISOString();
      date.textContent = timestamp.toLocaleDateString('zh-CN');
    }
    byline.append(name, date);
    const message = document.createElement('p');
    message.textContent = commentText(row.comment);
    item.append(byline, message);
    list.append(item);
  }

  async function load(reset = false) {
    if (signal.aborted || (listRequest && !reset)) return;
    // A slow read must neither block writing nor replace the post-submit refresh.
    listRequest?.abort();
    const current = listRequest = new AbortController();
    updateControls();
    listStatus.classList.remove('sr-only');
    listStatus.textContent = '正在读取评论…';
    try {
      let next = reset || retryFirstPage ? 1 : page + 1;
      retryFirstPage = next === 1;
      const previousLast = next === 1 ? null : list.lastElementChild;
      let hasMore;
      do {
        const data = await request(api, { path: articleId, page: next, pageSize: 20, sortBy: 'insertedAt_desc' }, { signal: current.signal });
        if (current.signal.aborted) return;
        if (next === 1) {
          list.replaceChildren();
          displayed.clear();
          total.hidden = !Number.isInteger(data.count) || (counter !== null && data.count === 0);
          total.textContent = total.hidden ? '' : data.count + ' 条';
        }
        for (const row of data.data) {
          append(row);
          for (const child of row.children || []) append(child);
        }
        page = next++;
        retryFirstPage = false;
        hasMore = page < data.totalPages;
      } while (hasMore && pendingAnchor && !document.getElementById(pendingAnchor));
      more.textContent = '查看更多';
      more.hidden = !hasMore;
      listStatus.textContent = displayed.size ? '' : '还没有评论。';
      if (counter) {
        form.elements.comment.placeholder = displayed.size ? '读到这里，想说点什么？' : '写下第一条留言…';
        listStatus.classList.toggle('sr-only', !displayed.size && !pendingAnchor);
      }
      if (pendingAnchor) {
        const target = document.getElementById(pendingAnchor);
        if (target && list.contains(target)) reveal(target);
        else { listStatus.textContent = '这条评论已不可见。'; reveal(section); }
        pendingAnchor = '';
      } else if (focusNewPage) {
        const firstNew = previousLast ? previousLast.nextElementSibling : list.firstElementChild;
        if (firstNew) {
          focusNewPage = false;
          reveal(firstNew, 'nearest');
        }
      }
    } catch {
      if (current.signal.aborted) return;
      listStatus.textContent = '评论暂时无法加载。';
      more.textContent = '重试';
      more.hidden = false;
    } finally {
      if (listRequest === current) {
        listRequest = null;
        if (!signal.aborted) {
          updateControls();
          if (focusNewPage && !more.hidden) more.focus({ preventScroll: true });
          focusNewPage = false;
        }
      }
    }
  }

  if (!resume) {
    list.replaceChildren();
    total.hidden = true;
    more.hidden = true;
  }
  // Removing a notice even briefly can shrink the page and clamp WebKit's
  // restored scroll position. Keep the settled footer through history moves.
  const notice = api ? '' : '评论服务尚未开放。';
  if (!resume && status.textContent !== notice) status.textContent = notice;
  if (!resume || saved.loading) listStatus.textContent = '';
  delete form.dataset.sending;
  updateControls();
  const stopSeeking = () => { pendingAnchor = ''; focusNewPage = false; };
  if (form.contains(document.activeElement)) stopSeeking();
  if (pendingAnchor) section.scrollIntoView({ block: 'start' });
  if (pendingAnchor === 'article-comments') {
    pendingAnchor = '';
    (api ? form.elements.nick : section).focus({ preventScroll: true });
  }
  if (!api) {
    form.elements.nick.disabled = true;
    form.elements.comment.disabled = true;
    return () => {};
  }
  // Neither a meteor link nor a page of older comments should pull a reader
  // back after they have scrolled, pressed a key or focused another control.
  for (const name of ['wheel', 'touchmove', 'keydown', 'focusin', 'pointerdown']) {
    document.addEventListener(name, stopSeeking, { signal, passive: true });
  }
  form.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey) || event.repeat ||
        event.isComposing || event.keyCode === 229 || event.defaultPrevented) return;
    event.preventDefault();
    if (!submit.disabled) form.requestSubmit(submit);
  }, { signal });
  more.addEventListener('click', event => {
    focusNewPage = event.detail === 0;
    void load();
  }, { signal });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (form.dataset.sending === 'true') return;
    const nick = form.elements.nick.value.trim();
    const comment = form.elements.comment.value.trim();
    if (!nick || !comment) {
      status.textContent = '请填写昵称和留言。';
      (nick ? form.elements.comment : form.elements.nick).focus();
      return;
    }
    stopSeeking();
    form.dataset.sending = 'true';
    updateControls();
    status.textContent = '正在发表…';
    try {
      const saved = await request(api, {}, {
        method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nick, comment, url: articleId }),
      });
      if (signal.aborted) return;
      if (form.elements.comment.value.trim() === comment) {
        form.elements.comment.value = '';
        refreshDraft?.();
      }
      const pending = saved?.status && saved.status !== 'approved';
      status.textContent = pending ? '留言已提交，等待审核。' : '留言已提交。';
      document.dispatchEvent(new Event('starry:comments-changed'));
      observer?.disconnect();
      void load(true);
    } catch (err) {
      if (!signal.aborted) status.textContent = err.name === 'TimeoutError'
        ? '提交结果暂未确认，请先查看留言列表再重试。'
        : err.name === 'TypeError' || err.name === 'SyntaxError' ? '暂时无法发表，留言已保留，请稍后重试。'
        : err.message || '发表失败，请重试。';
    } finally {
      if (!signal.aborted) { delete form.dataset.sending; updateControls(); }
    }
  }, { signal });
  if (!resume && (anchor || !window.IntersectionObserver)) void load();
  else if (!resume) {
    observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { observer.disconnect(); void load(); }
    }, { rootMargin: '120px' });
    observer.observe(section);
  }
  return () => {
    if (page > 0 && !retryFirstPage && !form.dataset.sending) {
      savedThreads.set(section, { api, articleId, page, displayed, loading: Boolean(listRequest) });
    }
    observer?.disconnect();
    controller.abort();
    listRequest?.abort();
  };
}

const legacy = document.querySelector('[data-kira-comments]');
if (legacy) mountComments(legacy.querySelector('.article-comments'), legacy.dataset.api, location.hash.slice(1));
