import { angles, clamp, domeIntersection, viewRay } from './dome.js';
import { renderGlyphs } from './observation.js';
import { unit, dialogBackdrop } from './motion.js';
import { enter, exit, DUR, STAGGER_STEP, STAGGER_MAX } from './tokens.js';
import { createAstrolabe } from './astrolabe.js';
import { prepareImages, settleWithin } from './image-readiness.js';
import { ARTICLE_STAR_SCALE } from './star-targets.js';
import { requestText } from './request.js';
import { uiCodepoints } from './font-coverage.js';

const normalize = value => String(value || '').normalize('NFKC').trim().toLocaleLowerCase();
// A pasted display ID can come from a previous edition of the same article.
const catalogueNumber = query => normalize(query).match(/^(sld-\d{4,})(?:\s*·\s*\d+\.\d+)?$/)?.[1];
const needsFullText = query => Boolean(query.trim() && !catalogueNumber(query));

// Search uses published calendar dates, never UTC conversion or the displayed row number.
export function findArticles(articles, documents, { query = '', year = '', magnitude = '' } = {}) {
  const numberOnly = catalogueNumber(query);
  const tokens = normalize(query).split(/\s+/).filter(Boolean);
  return articles.flatMap(article => {
    if (year && article.date.slice(0, 4) !== String(year)) return [];
    if (magnitude !== '' && Number(article.magnitude) !== Number(magnitude)) return [];
    if (numberOnly) return normalize(article.catalogNumber) === numberOnly ? [{ article, score: 100 }] : [];
    if (!tokens.length) return [{ article, score: 0 }];
    const title = normalize(article.title), number = normalize(article.catalogNumber);
    const metadata = normalize([article.displayId, ...(article.tags || []), ...(article.categories || [])].join(' '));
    let body;
    if (!tokens.every(token => {
      if (title.includes(token) || number.includes(token) || metadata.includes(token)) return true;
      body ??= normalize(documents.get(article.id));
      return body.includes(token);
    })) return [];
    const score = tokens.reduce((total, token) => total + (number === token ? 100 : number.includes(token) ? 40
      : title === token ? 80 : title.includes(token) ? 30 : metadata.includes(token) ? 15 : 1), 0);
    return [{ article, score }];
  }).sort((left, right) => right.score - left.score
    || String(right.article.timeOrder || right.article.date).localeCompare(String(left.article.timeOrder || left.article.date))
    || left.article.id.localeCompare(right.article.id)).map(result => result.article);
}

// The supplied circular grid uses zenith at its centre and horizon on its outer ring.
export function atlasPoint(position) {
  const { azimuth, elevation } = angles(position);
  const radius = 1 - clamp(elevation, 0, Math.PI / 2) / (Math.PI / 2);
  return { x: .5 + Math.sin(azimuth) * radius * .5, y: .5 - Math.cos(azimuth) * radius * .5 };
}

export function viewFootprint(camera, settings, width, height) {
  const points = [];
  for (let side = 0; side < 4; side++) for (let step = 0; step < 16; step++) {
    const t = step / 16;
    const [x, y] = side === 0 ? [t * width, 0] : side === 1 ? [width, t * height]
      : side === 2 ? [(1 - t) * width, height] : [0, (1 - t) * height];
    points.push(atlasPoint(domeIntersection(camera, viewRay(x, y, camera, settings))));
  }
  return points;
}

export function createArticleSearch({ articles, getScene, onRead, onOpen, onClose, onAnimate, articleUrl, isSoft }) {
  const dialog = document.getElementById('star-search');
  const artboard = dialog.querySelector('.search-artboard');
  const entry = document.getElementById('search-entry');
  const astrolabe = createAstrolabe(entry.querySelector('.search-entry-needle'));
  const map = dialog.querySelector('.search-map');
  const mapCanvas = map.querySelector('canvas');
  const starLayer = map.querySelector('.search-map-stars');
  const title = map.querySelector('.search-map-title');
  const input = document.getElementById('search-query');
  const toggle = document.getElementById('search-index-toggle');
  const index = document.getElementById('search-index');
  const results = document.getElementById('search-results');
  const feedback = document.getElementById('search-feedback');
  const clear = document.getElementById('search-clear');
  const glyphRoot = dialog.dataset.glyphRoot;
  let documents = new Map(), loading = null, loaded = false, loadError = false;
  let conditions = { query: '', year: '', magnitude: '' };
  let matched = new Set(articles.map(article => article.id));
  let composing = false, reading = null, closing = false, dialogAnimation = null;
  let openingTrigger = entry, readingTrigger = null, session = false;
  let lastMapKey = '', entryOrigin = null;
  let highlightedId = null;
  let titlePreparation = null, openingVersion = 0, preparedRows = false;
  const filterButtons = new Map();
  const filterSeams = new Map();
  const starButtons = new Map();
  const rowLinks = new Map();
  const backdropSheet = document.createElement('style');
  backdropSheet.textContent = '#star-search::backdrop {}'; document.head.append(backdropSheet);
  const backdrop = backdropSheet.sheet.cssRules[0].style;
  let backdropFocus = 0, outsidePointer = false;
  const setBackdrop = (progress, soft) => {
    backdropFocus = progress;
    Object.assign(backdrop, dialogBackdrop(progress, soft), {
      backdropFilter: `blur(${soft ? 0 : (1.2 * progress).toFixed(2)}px)`,
    });
  };
  setBackdrop(0, isSoft());

  function animateBackdrop(current) {
    // Changing a stylesheet rule on every RAF invalidates unrelated page styles.
    // Let the browser interpolate this rule, using the same duration and curve
    // as the iris. Only retargeting/settling writes to the stylesheet.
    backdrop.transition = 'none';
    setBackdrop(current.fromFocus, current.soft);
    void getComputedStyle(dialog, '::backdrop').backgroundColor;
    const curve = getComputedStyle(dialog).getPropertyValue(current.out ? '--ease-exit' : '--ease-enter');
    backdrop.transition = `background-color ${current.duration}ms ${curve}, backdrop-filter ${current.duration}ms ${curve}`;
    Object.assign(backdrop, dialogBackdrop(current.toFocus, current.soft), {
      backdropFilter: `blur(${current.soft ? 0 : (1.2 * current.toFocus).toFixed(2)}px)`,
    });
  }

  const hydrate = (root, priority = 'high') => {
    for (const image of root.querySelectorAll('img[data-search-src]')) {
      image.dataset.src = image.dataset.searchSrc;
      delete image.dataset.searchSrc;
    }
    return prepareImages(root, priority);
  };

  function prepare(priority = 'low') {
    if (!preparedRows && !session) {
      renderResults();
      preparedRows = true;
    }
    if (!titlePreparation && document.fonts) {
      // Hidden dialog rows do not request their fonts. Prepare only the glyphs
      // used by real titles during the existing passage, before they animate.
      const text = articles.map(article => article.title).join('');
      const uncovered = [...text].filter(character => !uiCodepoints.has(character.codePointAt(0))).join('');
      titlePreparation = Promise.all([
        document.fonts.load('16px "LXGW Marker Gothic UI"', text || ' '),
        ...(uncovered ? [document.fonts.load('16px "LXGW Marker Gothic"', uncovered)] : []),
      ]).catch(() => { titlePreparation = null; });
    }
    return Promise.allSettled([hydrate(dialog, priority), titlePreparation]);
  }

  for (const [kind, options] of [
    ['year', [...new Set(articles.map(article => article.date.slice(0, 4)))].sort().reverse()],
    ['magnitude', ['1.0', '2.5', '4.0']],
  ]) {
    const rail = dialog.querySelector(`[data-filter="${kind}"] .search-filter-options`);
    const buttons = options.map(value => {
      const button = document.createElement('button');
      button.type = 'button'; button.dataset.value = value;
      button.setAttribute('aria-label', kind === 'year' ? `${value} 年` : `博客星等 ${value}`);
      button.setAttribute('aria-pressed', 'false');
      // Preserve the complete native black rail, cyan edge and digits in each supplied PNG cell.
      const nativeValues = kind === 'year' ? ['2026', '2025', '2024'] : ['1.0', '2.5', '4.0'];
      const nativeColumn = nativeValues.indexOf(value);
      const artwork = document.createElement('span'); artwork.className = 'search-filter-art';
      artwork.setAttribute('aria-hidden', 'true');
      const image = document.createElement('img'); image.dataset.searchSrc = dialog.dataset.filterSrc;
      image.alt = ''; image.draggable = false;
      if (nativeColumn >= 0) {
        const cellWidth = kind === 'year' ? 241 / 3 : 223 / 3;
        image.style.width = `${383 / cellWidth * 100}%`;
        image.style.left = `${-(142 + nativeColumn * cellWidth) / cellWidth * 100}%`;
        image.style.height = '200%'; image.style.top = kind === 'year' ? '0' : '-100%';
      } else {
        // Other real years reuse a blank strip of the native rail beneath the existing number glyphs.
        image.style.width = '9575%'; image.style.left = '-5800%';
        image.style.height = '200%'; image.style.top = '0';
        const digits = document.createElement('span'); digits.className = 'search-filter-digits';
        renderGlyphs(digits, value, glyphRoot); button.append(digits);
      }
      artwork.append(image); button.prepend(artwork);
      button.addEventListener('click', () => {
        conditions[kind] = conditions[kind] === value ? '' : value;
        changed();
      });
      rail.append(button);
      return button;
    });
    // One light seam per rail glides between choices instead of each option owning an underline.
    const seam = document.createElement('span'); seam.className = 'search-filter-seam';
    seam.setAttribute('aria-hidden', 'true'); seam.dataset.on = 'false';
    rail.append(seam); filterSeams.set(kind, { seam, value: '' });
    filterButtons.set(kind, buttons);
  }

  for (const article of articles) {
    const star = document.createElement('button');
    star.type = 'button'; star.className = 'search-map-star';
    star.dataset.articleId = article.id;
    const reticle = document.createElement('span'); reticle.className = 'search-map-reticle';
    reticle.setAttribute('aria-hidden', 'true'); star.append(reticle);
    star.setAttribute('aria-label', `阅读：${article.title}，${article.displayId}`);
    star.addEventListener('mouseenter', () => highlight(article.id, true));
    star.addEventListener('mouseleave', () => highlight(null));
    star.addEventListener('focus', () => highlight(article.id, true));
    star.addEventListener('blur', () => highlight(null));
    star.addEventListener('click', event => readMapStar(event, article.id));
    starLayer.append(star); starButtons.set(article.id, star);
    const row = document.createElement('a');
    row.className = 'search-result'; row.href = articleUrl(article).pathname;
    row.dataset.articleId = article.id;
    row.setAttribute('aria-label', `${article.title}，${article.date}，${article.displayId}`);
    const label = document.createElement('span'); label.className = 'search-result-name';
    const name = document.createElement('span'); name.textContent = article.title;
    const date = document.createElement('time'); date.dateTime = article.date; date.textContent = article.date;
    const id = document.createElement('span'); id.className = 'search-result-id';
    id.textContent = article.displayId;
    const mark = document.createElement('span'); mark.className = 'search-result-mark';
    mark.setAttribute('aria-hidden', 'true');
    label.append(name, date); row.append(mark, label, id);
    row.addEventListener('mouseenter', () => highlight(article.id));
    row.addEventListener('mouseleave', () => highlight(null));
    row.addEventListener('focus', () => highlight(article.id));
    row.addEventListener('blur', () => highlight(null));
    row.addEventListener('click', event => {
      if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault(); void read(article.id, row);
    });
    rowLinks.set(article.id, row);
  }

  function readMapStar(event, fallbackId) {
    let id = fallbackId;
    if (event.detail > 0) {
      // Nearby 44px targets can overlap. Resolve the visible point the visitor
      // tapped, rather than letting the last button in source order win.
      let distance = Infinity;
      for (const [key, button] of starButtons) {
        if (!matched.has(key)) continue;
        const rect = button.getBoundingClientRect();
        const dx = event.clientX - rect.left - rect.width / 2;
        const dy = event.clientY - rect.top - rect.height / 2;
        const next = Math.hypot(dx, dy);
        if (Math.abs(dx) <= rect.width / 2 && Math.abs(dy) <= rect.height / 2 && next < distance) {
          id = key; distance = next;
        }
      }
    }
    highlight(id);
    void read(id, starButtons.get(id));
  }

  function focusSearchControl() {
    // Opening the chart or clearing a filter should not summon a phone keyboard.
    const compact = matchMedia('(max-width: 760px), (pointer: coarse)').matches;
    (compact ? document.getElementById('close-search') : input).focus({ preventScroll: true });
  }

  function setIndex(open) {
    const wasOpen = artboard.dataset.indexOpen === 'true';
    index.hidden = false;
    index.inert = !open;
    index.setAttribute('aria-hidden', String(!open));
    dialog.dataset.indexOpen = String(open);
    artboard.dataset.indexOpen = String(open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? '收起检索索引' : '展开检索索引');
    if (open && !wasOpen) revealRows();
  }

  // Rows rise in sequence when the index opens or the result set changes.
  function revealRows() {
    const rows = [...results.children];
    for (const row of rows) row.classList.remove('is-entering');
    if (isSoft() || !rows.length) return;
    const arriving = dialog.dataset.motion === 'opening';
    void results.offsetWidth;
    rows.forEach((row, order) => {
      row.style.setProperty('--row-delay', `${Math.min(order, STAGGER_MAX + 2) * STAGGER_STEP * (arriving ? .5 : 1) + (arriving ? 0 : 60)}ms`);
      row.classList.add('is-entering');
    });
  }

  // The seam travels from the previous choice; a first choice ignites in place.
  function placeSeams() {
    for (const [kind, state] of filterSeams) {
      const { seam } = state, value = conditions[kind];
      const button = filterButtons.get(kind).find(item => item.dataset.value === value);
      if (!button || !button.offsetWidth) { seam.dataset.on = 'false'; state.value = ''; continue; }
      if (state.value === value) continue;
      const inset = button.offsetWidth * .16;
      const fresh = !state.value || isSoft();
      if (fresh) seam.dataset.instant = 'true';
      seam.style.setProperty('--seam-x', `${button.offsetLeft + inset}px`);
      seam.style.setProperty('--seam-w', `${button.offsetWidth - inset * 2}px`);
      if (fresh) { void seam.offsetWidth; delete seam.dataset.instant; }
      seam.dataset.on = 'true'; state.value = value;
      seam.classList.remove('is-flash'); void seam.offsetWidth; seam.classList.add('is-flash');
    }
  }

  function changed() {
    cancelRead();
    conditions.query = input.value;
    if (needsFullText(conditions.query) && !loaded && !loading && !loadError) void loadDocuments();
    if (conditions.query.trim() || conditions.year || conditions.magnitude) setIndex(true);
    renderResults();
  }

  function renderResults(preserveScroll = false) {
    const scrollTop = results.scrollTop;
    for (const [kind, buttons] of filterButtons) for (const button of buttons) {
      button.setAttribute('aria-pressed', String(conditions[kind] === button.dataset.value));
    }
    const waiting = needsFullText(conditions.query) && !loaded && !loadError;
    const failed = needsFullText(conditions.query) && loadError;
    const found = findArticles(articles, documents, conditions);
    matched = new Set(found.map(article => article.id));
    if (highlightedId && !matched.has(highlightedId)) highlight(null);
    // Titles, labels and catalogue numbers are already in the scene index.
    // They remain useful while full text is loading or temporarily unavailable.
    const rows = found.map(article => rowLinks.get(article.id));
    const same = rows.length === results.children.length && rows.every((row, i) => results.children[i] === row);
    if (!same) {
      const focused = document.activeElement;
      const inList = results.contains(focused) && focused !== results;
      results.replaceChildren(...rows);
      if (inList) (rows.includes(focused) ? focused : input).focus({ preventScroll: true });
    }
    results.scrollTop = preserveScroll ? scrollTop : 0;
    if (!same && !preserveScroll && artboard.dataset.indexOpen === 'true') revealRows();
    placeSeams();
    dialog.dataset.searchError = String(failed);
    feedback.textContent = reading ? '正在准备正文…' : waiting ? '正在准备正文检索…' : failed ? '正文检索暂不可用，点放大镜重试'
      : found.length ? `${found.length} 篇文章` : '未找到匹配文章';
    clear.hidden = !(conditions.query || conditions.year || conditions.magnitude);
    lastMapKey = '';
    paintMap();
  }

  async function loadDocuments() {
    if (loaded) return;
    if (loading) return loading;
    loadError = false;
    loading = requestText(dialog.dataset.searchUrl)
      .then(text => {
        const data = JSON.parse(text);
        if (data.version !== 1 || !Array.isArray(data.documents)
          || data.documents.some(item => typeof item.id !== 'string' || typeof item.text !== 'string')) {
          throw new Error('The search documents do not match the published articles.');
        }
        const byId = new Map(data.documents.map(item => [item.id, item.text]));
        if (articles.some(article => !byId.has(article.id))) throw new Error('The search documents do not match the published articles.');
        documents = byId;
        loaded = true;
      }).catch(error => { loadError = true; console.warn('Article search could not be loaded.', error); })
      .finally(() => { loading = null; if (dialog.open && conditions.query.trim()) renderResults(true); });
    return loading;
  }

  function open(trigger) {
    if (dialog.open || session) return;
    openingTrigger = trigger;
    session = true;
    const version = ++openingVersion;
    const origin = entry.getBoundingClientRect();
    entryOrigin = origin.width ? { x: origin.left + origin.width / 2, y: origin.top + origin.height / 2 } : null;
    conditions = { query: '', year: '', magnitude: '' }; input.value = '';
    setIndex(false);
    closing = false; setUnfold(0);
    dialog.dataset.motion = 'preparing';
    dialog.setAttribute('aria-busy', 'true');
    // The first keystroke belongs to this query, even while the chart is
    // unfolding or its artwork is loading. Compact views keep the IME closed.
    artboard.inert = false;
    dialog.showModal();
    focusSearchControl();
    // Give the native modal its own layout frame before updating the title list
    // and map. The iris stays closed during these bounded preparation steps.
    const layout = new Promise(resolve => requestAnimationFrame(() => {
      if (version === openingVersion && session && !closing && dialog.open) {
        renderResults();
      }
      requestAnimationFrame(resolve);
    }));
    void settleWithin(Promise.all([prepare('high'), layout])).then(() => {
      if (version !== openingVersion) return;
      if (!reading) dialog.removeAttribute('aria-busy');
      if (!session || closing || !dialog.open) return;
      return animateDialog(false, entryOrigin, true);
    });
    onOpen();
  }

  // The chart unfolds out of the astrolabe as an iris and folds back into it on close.
  // One progress value drives the aperture, the sheet, the staged furniture and the
  // star ignition, so an interrupted open closes from exactly where it was.
  let unfold = 0;
  const unfoldLayers = [dialog, ...dialog.querySelectorAll('.search-artboard, .search-map, .search-heading, .search-bar, .search-filters, #search-index-toggle, .search-map canvas, .search-map-star')];
  let unfoldValue = '';
  function setUnfold(value) {
    unfold = value;
    const next = value.toFixed(4);
    if (next === unfoldValue) return;
    unfoldValue = next;
    // This registered property does not inherit: update only the moving layers,
    // rather than invalidating all title, image and reticle descendants per frame.
    for (const layer of unfoldLayers) layer.style.setProperty('--unfold', next);
  }
  function aperture(origin, expandIndex = false) {
    const rect = dialog.getBoundingClientRect();
    const x = origin ? origin.x - rect.left : rect.width * .08;
    const y = origin ? origin.y - rect.top : rect.height * .92;
    const reach = Math.max(...[[0, 0], [rect.width, 0], [0, rect.height], [rect.width, rect.height]]
      .map(([cx, cy]) => Math.hypot(cx - x, cy - y)));
    const extra = expandIndex ? Math.max(0, dialog.querySelector('.search-base').offsetWidth - rect.width) : 0;
    dialog.style.setProperty('--iris-x', `${x.toFixed(1)}px`);
    dialog.style.setProperty('--iris-y', `${y.toFixed(1)}px`);
    // Start at the dialog's nearest edge so the iris is visible from the first frame.
    const near = Math.hypot(Math.max(0, -x, x - rect.width), Math.max(0, -y, y - rect.height));
    dialog.style.setProperty('--iris-r0', `${Math.max(0, near - 8).toFixed(1)}px`);
    // Cover the eventual panel width before its sidebar starts moving, so the
    // larger surface never pops out of the original, smaller aperture at rest.
    dialog.style.setProperty('--iris-r', `${Math.ceil(reach + extra + 24)}px`);
  }
  function animateDialog(out = false, origin = entryOrigin, expandIndex = false) {
    const soft = isSoft(), fromFocus = backdropFocus, fromUnfold = dialogAnimation || out ? unfold : 0;
    cancelDialogAnimation();
    aperture(origin, expandIndex);
    dialog.dataset.motion = out ? 'closing' : 'opening'; dialog.dataset.soft = String(soft); artboard.inert = out;
    const span = out ? fromUnfold : 1 - fromUnfold;
    // Only the first opening needs time for the index's full panel transition.
    const full = soft ? (out ? DUR.hover - 60 : DUR.press + 70)
      : out ? DUR.panel - 60 : expandIndex ? DUR.scene - 80 : DUR.panel;
    const finished = new Promise(resolve => {
      dialogAnimation = { start:performance.now(), duration:Math.max(1, full * Math.max(span, .35)),
        fromFocus, toFocus:out ? 0 : 1, fromUnfold, toUnfold:out ? 0 : 1, out, soft, expandIndex, resolve };
    });
    animateBackdrop(dialogAnimation);
    tickDialog(performance.now());
    onAnimate();
    return finished;
  }

  function cancelDialogAnimation() {
    const current = dialogAnimation; dialogAnimation = null;
    if (current) {
      backdrop.transition = 'none';
      setBackdrop(backdropFocus, current.soft);
    }
    current?.resolve();
    artboard.inert = false; delete dialog.dataset.motion;
  }

  function tickDialog(now) {
    if (!dialogAnimation) return;
    const current = dialogAnimation;
    const finish = !current.soft && isSoft();
    if (finish) {
      current.soft = true;
      dialog.dataset.soft = 'true';
    }
    const progress = finish ? 1 : unit((now - current.start) / current.duration);
    const curve = current.out ? exit : enter;
    setUnfold(current.fromUnfold + (current.toUnfold - current.fromUnfold) * curve(progress));
    backdropFocus = current.fromFocus + (current.toFocus - current.fromFocus) * curve(progress);
    // Start the sidebar while the chart is still moving, before its long ease-out.
    if (current.expandIndex && progress >= .4) {
      current.expandIndex = false;
      setIndex(true);
    }
    if (progress === 1) cancelDialogAnimation();
  }

  async function close() {
    if (!dialog.open || closing) return;
    cancelRead();
    openingVersion++;
    dialog.removeAttribute('aria-busy');
    closing = true;
    await animateDialog(true);
    if (!closing) return;
    session = false; dialog.close(); closing = false; highlight(null);
    entry.hidden = false; onClose(); openingTrigger?.focus({ preventScroll: true });
  }

  function cancelRead() {
    if (!reading) return;
    reading.star?.classList.remove('is-departing');
    reading = null;
    dialog.removeAttribute('aria-busy');
    delete dialog.dataset.departing;
  }

  async function read(id, trigger) {
    if (reading?.id === id || closing || !dialog.open || !matched.has(id)) return;
    cancelRead();
    const star = starButtons.get(id);
    const current = reading = { id, star, trigger };
    feedback.textContent = '正在准备正文…';
    dialog.setAttribute('aria-busy', 'true');
    // Departure beat: the chosen star blooms while the rest of the chart recedes,
    // so the reader appears to open out of that point rather than cut in.
    star?.classList.add('is-departing'); dialog.dataset.departing = 'true';
    try {
      // Start the request at the click. Keep the complete departure beat,
      // including when a cached article or a fast failure settles first.
      const departure = isSoft() ? Promise.resolve() : new Promise(resolve => setTimeout(resolve, 280));
      const version = openingVersion;
      const canOpen = () => current === reading && version === openingVersion && dialog.open && matched.has(id);
      const opened = await onRead(id, star?.isConnected ? star : trigger, departure, canOpen);
      if (!opened && canOpen()) feedback.textContent = '这篇文章暂时无法加载，请重试。';
    } finally {
      if (reading === current) cancelRead();
    }
  }

  // Only the index itself moves. Scrolling an ancestor into view would pull the
  // chart away from the pointer, especially with the stacked mobile layout.
  function revealIndexRow(id) {
    const row = rowLinks.get(id);
    if (artboard.dataset.indexOpen !== 'true' || row?.parentElement !== results || !results.clientHeight) return;
    // A new star supersedes any unfinished smooth scroll, even if its row is
    // already visible at this instant.
    results.scrollTo({ top: results.scrollTop, behavior: 'instant' });
    const top = row.offsetTop, bottom = top + row.offsetHeight;
    const start = results.scrollTop, end = start + results.clientHeight;
    if (top >= start && bottom <= end) return;
    const target = top < start || row.offsetHeight > results.clientHeight
      ? top - 8 : bottom - results.clientHeight + 8;
    results.scrollTo({ top: target, behavior: isSoft() ? 'instant' : 'smooth' });
  }

  function placeTitle(star) {
    const width = map.clientWidth, height = map.clientHeight;
    if (!star || !width || !height) return;
    const x = parseFloat(star.style.left) * width / 100, y = parseFloat(star.style.top) * height / 100;
    const inset = 8, gap = 48, labelWidth = title.offsetWidth, labelHeight = title.offsetHeight;
    const below = y - gap - inset < labelHeight && height - y > y;
    title.dataset.below = String(below);
    const left = clamp(x - labelWidth / 2 - 16, inset, Math.max(inset, width - labelWidth - inset));
    const top = clamp(below ? y + gap : y - gap - labelHeight, inset, Math.max(inset, height - labelHeight - inset));
    title.style.left = `${left}px`; title.style.top = `${top}px`;
    // Meet the rule off-centre, reversing the slant near the map's left edge.
    // Start just outside the reticle so the line never cuts through the star.
    const joinX = left + clamp(x - left + (x - 36 >= left + 12 ? -36 : 36), 12, labelWidth - 12);
    const joinY = top + (below ? 0 : labelHeight);
    const dx = joinX - x, dy = joinY - y, distance = Math.hypot(dx, dy);
    const clearance = Math.min(17, distance);
    const startX = x + dx / distance * clearance, startY = y + dy / distance * clearance;
    title.style.setProperty('--leader-x', `${startX - left}px`);
    title.style.setProperty('--leader-y', `${startY - top}px`);
    title.style.setProperty('--leader-length', `${Math.max(0, distance - clearance)}px`);
    title.style.setProperty('--leader-angle', `${Math.atan2(dy, dx)}rad`);
  }

  function highlight(id, followIndex = false) {
    if (id && !matched.has(id)) return;
    highlightedId = id;
    for (const [key, star] of starButtons) star.classList.toggle('is-highlighted', id === key);
    for (const [key, row] of rowLinks) row.classList.toggle('is-highlighted', id === key);
    const article = articles.find(article => article.id === id);
    // While one star is singled out the rest of the chart steps back a little.
    if (article) dialog.dataset.focusing = 'true'; else delete dialog.dataset.focusing;
    title.dataset.on = String(Boolean(article));
    if (article) title.hidden = false;
    if (article) {
      const star = starButtons.get(id);
      title.textContent = '';
      const name = document.createElement('span'); name.className = 'search-map-title-name'; name.textContent = article.title;
      const meta = document.createElement('span'); meta.className = 'search-map-title-meta';
      const date = document.createElement('time'); date.dateTime = article.date; date.textContent = article.date.replaceAll('-', '.');
      const displayId = document.createElement('span'); displayId.textContent = article.displayId;
      meta.append(date, displayId);
      title.append(name, meta);
      placeTitle(star);
      if (followIndex) revealIndexRow(id);
    }
  }

  function drawView(canvas, scene) {
    const size = Math.round(canvas.clientWidth), ratio = Math.min(devicePixelRatio || 1, 2);
    if (!size) return;
    if (canvas.width !== Math.round(size * ratio)) canvas.width = canvas.height = Math.round(size * ratio);
    const context = canvas.getContext('2d');
    if (!context) return;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, size, size);
    context.save();
    context.beginPath(); context.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2); context.clip();
    const boundary = viewFootprint(scene.camera, scene.settings, scene.width, scene.height);
    context.beginPath();
    boundary.forEach((point, i) => i ? context.lineTo(point.x * size, point.y * size) : context.moveTo(point.x * size, point.y * size));
    context.closePath(); context.fillStyle = '#b9e7ff12'; context.fill();
    context.strokeStyle = '#b9e7ff99'; context.lineWidth = 1; context.stroke();
    const centre = atlasPoint(domeIntersection(scene.camera, viewRay(scene.width / 2, scene.height / 2, scene.camera, scene.settings)));
    context.beginPath(); context.arc(centre.x * size, centre.y * size, 3, 0, Math.PI * 2);
    context.strokeStyle = '#62d5ff'; context.stroke();
    context.restore();
  }

  function sceneKey(scene) {
    return [scene.mode, scene.selected, scene.width, scene.height, ...Object.values(scene.camera).map(value => value.toFixed(4))].join('|');
  }

  function paintMap() {
    if (!dialog.open) return;
    const scene = getScene(), key = sceneKey(scene) + mapCanvas.clientWidth;
    if (key === lastMapKey) return;
    lastMapKey = key;
    drawView(mapCanvas, scene);
    for (const article of articles) {
      const point = atlasPoint(scene.positionOf(article)), star = starButtons.get(article.id);
      const left = `${point.x * 100}%`, top = `${point.y * 100}%`;
      const moved = star.style.left !== left || star.style.top !== top;
      star.style.left = left; star.style.top = top;
      star.style.setProperty('--ring', (Math.hypot(point.x - .5, point.y - .5) * 2).toFixed(3));
      const enabled = matched.has(article.id);
      star.disabled = !enabled;
      star.classList.toggle('is-selected', enabled && scene.selected === article.id);
      star.classList.toggle('is-muted', !enabled);
      const starSize = article.magnitude === 1 ? 9 : article.magnitude === 2.5 ? 7 : 5;
      star.style.setProperty('--star-size', `${(starSize * ARTICLE_STAR_SCALE).toFixed(2)}px`);
      if (moved && highlightedId === article.id) placeTitle(star);
    }
  }

  entry.addEventListener('click', () => open(entry));
  for (const event of ['pointerenter', 'focus', 'touchstart']) {
    entry.addEventListener(event, () => { void prepare('high'); }, { passive: true });
  }
  document.getElementById('close-search').addEventListener('click', close);
  dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
  dialog.addEventListener('keydown', event => {
    if (composing || event.isComposing || event.keyCode === 229 || event.defaultPrevented ||
        event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    if (reading && event.key === 'Escape') {
      event.preventDefault();
      void close();
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    if (event.target !== input && event.target.parentElement !== results) return;
    const down = event.key === 'ArrowDown';
    if (event.target === input && (!down || !results.firstElementChild)) return;
    event.preventDefault();
    const next = event.target === input ? results.firstElementChild :
      down ? event.target.nextElementSibling : event.target.previousElementSibling || input;
    if (!next) return;
    if (index.inert) setIndex(true);
    next.focus();
  });
  const outside = event => {
    const rect = dialog.getBoundingClientRect();
    return event.target === dialog && (event.clientX < rect.left || event.clientX > rect.right
      || event.clientY < rect.top || event.clientY > rect.bottom);
  };
  dialog.addEventListener('pointerdown', event => { outsidePointer = outside(event); });
  dialog.addEventListener('click', event => {
    if (event.button === 0 && outsidePointer && outside(event)) void close();
    outsidePointer = false;
  });
  toggle.addEventListener('click', () => {
    if (dialogAnimation) dialogAnimation.expandIndex = false;
    setIndex(artboard.dataset.indexOpen !== 'true');
  });
  input.addEventListener('compositionstart', () => { composing = true; cancelRead(); });
  input.addEventListener('compositionend', () => { composing = false; changed(); });
  input.addEventListener('input', event => { if (!composing && !event.isComposing) changed(); });
  dialog.querySelector('form').addEventListener('submit', event => {
    event.preventDefault(); if (composing) return; setIndex(true);
    if (loadError && needsFullText(input.value)) void loadDocuments();
    changed();
    if (matchMedia('(pointer: coarse)').matches) input.blur();
  });
  clear.addEventListener('click', () => {
    cancelRead();
    conditions = { query: '', year: '', magnitude: '' }; input.value = '';
    renderResults(); focusSearchControl();
  });
  new ResizeObserver(() => {
    lastMapKey = ''; paintMap();
    for (const state of filterSeams.values()) state.value = '';
    if (dialog.open) placeSeams();
    if (highlightedId) placeTitle(starButtons.get(highlightedId));
  }).observe(artboard);
  new ResizeObserver(() => {
    if (highlightedId) placeTitle(starButtons.get(highlightedId));
  }).observe(title);

  return {
    prepare,
    get isOpen() { return dialog.open; },
    get animating() { return Boolean(dialogAnimation); },
    suspend() {
      readingTrigger = reading?.trigger || document.activeElement;
      openingVersion++;
      cancelRead();
      dialog.removeAttribute('aria-busy');
      closing = false; cancelDialogAnimation(); dialog.close(); setUnfold(0); setBackdrop(0, isSoft());
      // A new display cycle would replay the stagger and hide the return target.
      for (const row of results.children) row.classList.remove('is-entering');
    },
    resume() {
      if (!session || dialog.open) return;
      // Measure the actual row or star at its final scale before the first
      // paint. A closed dialog has no layout, and a delayed focus steals input.
      setUnfold(1);
      dialog.showModal();
      renderResults(true);
      if (dialog.contains(readingTrigger) && !readingTrigger.closest('[inert], [hidden], :disabled')) {
        readingTrigger.focus({ preventScroll: true });
      } else focusSearchControl();
      const anchor = document.activeElement.getBoundingClientRect();
      void animateDialog(false, anchor.width
        ? { x: anchor.left + anchor.width / 2, y: anchor.top + anchor.height / 2 } : entryOrigin);
    },
    abandon() { openingVersion++; cancelRead(); dialog.removeAttribute('aria-busy'); session = false; closing = false; cancelDialogAnimation(); if (dialog.open) dialog.close(); setUnfold(0); setBackdrop(0, isSoft()); },
    update(now, active) {
      tickDialog(now);
      const hidden = !active || dialog.open;
      if (entry.hidden !== hidden) entry.hidden = hidden;
      if (!hidden) astrolabe.update(getScene().camera);
    },
  };
}
