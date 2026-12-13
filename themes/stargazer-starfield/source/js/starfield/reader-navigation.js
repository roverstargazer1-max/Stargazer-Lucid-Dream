// The loader reuses the same article nodes. Pin the point halfway down the
// viewport so returning after a zoom or a rotation still finds the same text.
export function captureReadingPosition(scroller) {
  const top = scroller.scrollTop;
  if (top <= 1) return { top: 0 };
  if (top + scroller.clientHeight >= scroller.scrollHeight - 1) return { end: true };
  const viewport = scroller.getBoundingClientRect();
  const x = viewport.left + viewport.width / 2, y = viewport.top + viewport.height / 2;
  const anchor = scroller.ownerDocument.elementsFromPoint(x, y).find(node => node !== scroller && scroller.contains(node));
  const box = anchor?.getBoundingClientRect();
  return box?.height ? { top, anchor, fraction: (y - box.top) / box.height } : { top };
}

export function restoreReadingPosition(scroller, position) {
  if (position?.end) {
    scroller.scrollTop = scroller.scrollHeight - scroller.clientHeight;
  } else if (position?.anchor && scroller.contains(position.anchor)) {
    const box = position.anchor.getBoundingClientRect();
    const viewport = scroller.getBoundingClientRect();
    scroller.scrollTop += box.top + position.fraction * box.height - (viewport.top + viewport.height / 2);
  } else {
    scroller.scrollTop = position?.top || 0;
  }
}

export function revealArticleFragment(scroller, hash) {
  if (!hash) return;
  let id;
  try { id = decodeURIComponent(hash.slice(1)); }
  catch { return; }
  const target = [...scroller.querySelectorAll('#reader-content [id]')].find(node => node.id === id);
  if (!target) return;
  if (target.tabIndex < 0 && !target.hasAttribute('tabindex')) target.tabIndex = -1;
  target.focus({ preventScroll: true });
  scroller.scrollTop += target.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
}

export function createPageIdentity(document) {
  const { siteTitle, blogCurrentRoot, starryRoot } = document.body.dataset;
  const canonical = document.querySelector('link[rel="canonical"]');
  const home = { title: siteTitle, url: new URL(blogCurrentRoot ? '/' : starryRoot, canonical.href).href };
  const collection = { title: document.title, url: canonical.href };
  let displayed;
  return function syncPageIdentity(article, collectionOpen) {
    const page = article || (collectionOpen ? collection : home);
    if (page === displayed) return;
    displayed = page;
    document.title = article ? `${article.title} · ${home.title}` : page.title;
    canonical.href = article ? new URL(article.path, home.url).href : page.url;
  };
}
