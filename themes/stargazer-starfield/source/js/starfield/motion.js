// One clock for the camera, the reading window and the mist reveal. No animation-library dependency.
import { createPreviewMemory } from './experience.js';
import { smooth, cue, settle, enter, exit, unit, DUR, staggerDelay, ENTRANCE, PREVIEW, TRAVEL_SCENE, TRAVEL_QUICK } from './tokens.js';
export { unit, smooth, cue, ENTRANCE, PREVIEW, TRAVEL_SCENE, TRAVEL_QUICK, staggerDelay };

// The article reader and star chart share the same focus reveal and backdrop.
export function dialogFrames(soft, opening, pose = null) {
  return [pose ? { opacity: pose.opacity, filter: soft ? 'none' : pose.filter }
    : { opacity: 0, filter: soft ? 'none' : 'blur(2px)' },
  { opacity: opening ? 1 : 0, filter: soft ? 'none' : opening ? 'blur(0px)' : 'blur(1.5px)' }];
}
export function dialogDuration(soft, opening) {
  return soft ? (opening ? DUR.press + 70 : DUR.hover - 60) : (opening ? DUR.panel : DUR.quick - 20);
}
export function dialogBackdrop(progress, soft) {
  return { background: `rgb(6 13 48 / ${(.15 * progress).toFixed(3)})`,
    backdropFilter: `blur(${soft ? 0 : (2.4 * progress).toFixed(2)}px)` };
}

// The window and open sky share this camera, even before the entry button is pressed.
// Dolly and pan together on one smooth curve; only the end of the shot settles.
export function entranceFrame(elapsed, windowZoom = 1) {
  const turn = cue(elapsed, ENTRANCE.turnStart, ENTRANCE.duration);
  const progress = unit(elapsed / ENTRANCE.passage), distance = 1 - smooth(progress);
  return {
    x: -180 * distance,
    y: -50 * distance,
    z: -420 * distance,
    yaw: ENTRANCE.turn * turn,
    pitch: .43 + .09 * Math.sin(Math.PI * turn) ** 2,
    zoom: windowZoom + (.72 - windowZoom) * turn,
    bank: 0,
    clarity: cue(elapsed, ENTRANCE.clarify, ENTRANCE.clear),
    stage: elapsed < ENTRANCE.passage ? 'passage' : 'turning',
    done: elapsed >= ENTRANCE.duration,
  };
}
// Reverse the near-window journey from wherever exploration left the camera.
// Anchor the reverse lens to the actual passage endpoint to avoid a jump on return.
export function returnFrame(progress, from, windowZoom = 1) {
  const t = unit(progress);
  const reverse = entranceFrame(ENTRANCE.duration * (1 - t), windowZoom);
  const end = entranceFrame(ENTRANCE.duration, windowZoom);
  const remaining = reverse.yaw / ENTRANCE.turn;
  const homeYaw = from.yaw + Math.atan2(Math.sin(-from.yaw), Math.cos(-from.yaw));
  return {
    x: reverse.x + from.x * remaining,
    y: reverse.y + from.y * remaining,
    z: reverse.z + from.z * remaining,
    yaw: homeYaw + (from.yaw - homeYaw) * remaining,
    pitch: reverse.pitch + (from.pitch - end.pitch) * remaining,
    zoom: reverse.zoom + (from.zoom - end.zoom) * remaining,
    bank: 0,
  };
}
export function approachFrame(progress) {
  return {
    aim: cue(progress, .025, .78),
    distance: cue(progress, .09, 1),
    lens: cue(progress, .16, 1),
    gather: cue(progress, 0, .22),
    ink: cue(progress, .43, 1),
  };
}

// Reading gestures seek a paused timeline; room transitions play on the browser's
// timeline with the same clock as the Canvas camera, without a seek on every RAF.
export function createTimeline() {
  const effects = [];
  return {
    add(element, frames, start = 0, end = 1) {
      const effect = element.animate(frames, { duration: 1000, fill: 'both', easing: 'linear' });
      effect.pause();
      effect.finished.catch(() => {}); // Cancellation is expected on retarget/return.
      effects.push({ effect, start, end });
      effect.currentTime = 0;
    },
    seek(progress) {
      for (const { effect, start, end } of effects) {
        effect.currentTime = cue(progress, start, end) * 1000;
      }
    },
    play(startTime, duration, direction = 1) {
      for (const { effect, start, end } of effects) {
        effect.effect.updateTiming({ duration: duration * (end - start), delay: duration * start, endDelay: duration * (1 - end) });
        effect.currentTime = direction > 0 ? 0 : duration;
        effect.playbackRate = direction;
        effect.play();
        effect.startTime = direction > 0 ? startTime : startTime + duration;
      }
    },
    cancel() { for (const { effect } of effects) effect.cancel(); effects.length = 0; },
  };
}

export function createStarMotion({ preview, reader, scroller, isSoft, onAnimate = () => {} }) {
  let approach = null, page = null, focusProgress = 1, previewRect = null;
  const memory = createPreviewMemory();
  const body = document.body;
  // Transition the backdrop independently. Rewriting a stylesheet rule on every
  // frame invalidates styles throughout the page, including the entire article.
  const backdropSheet = document.createElement('style');
  backdropSheet.textContent = '#reader::backdrop {}';
  document.head.append(backdropSheet);
  const backdrop = backdropSheet.sheet.cssRules[0].style;
  let backdropFocus = 0;
  function setBackdrop(progress, soft) {
    backdropFocus = progress;
    backdrop.transition = 'none';
    Object.assign(backdrop, dialogBackdrop(progress, soft));
  }
  setBackdrop(0, isSoft());
  function clearApproach() {
    approach?.timeline.cancel(); approach = null;
    memory.cancel();
    preview.removeAttribute('aria-busy'); delete preview.dataset.reveal;
  }
  function beginApproach(start = performance.now(), articleId, resumed = null) {
    clearApproach(); focusProgress = 0;
    const token = memory.begin(articleId);
    body.dataset.focus = 'approaching';
    const timeline = createTimeline(), soft = isSoft();
    const repeat = resumed?.repeat ?? token.repeat;
    const duration = soft ? TRAVEL_QUICK : repeat ? 700 : PREVIEW.duration;
    preview.dataset.presentation = soft ? 'soft' : repeat ? 'repeat' : 'first';
    previewRect = preview.hidden ? null : preview.getBoundingClientRect();
    // Real text emerges through a slight loss of focus; no masks or copied text.
    timeline.add(preview, [{ opacity: 0 }, { opacity: 1 }], 0, soft ? 1 : .75);
    for (const [order, element] of [...preview.querySelectorAll('#preview-date, #preview-title')].entries()) {
      // Stagger by the shared step so the date and title arrive as one gesture
      // rather than two independently-delayed fades.
      const delay = soft ? 0 : .08 + staggerDelay(order) / 1000;
      timeline.add(element, [
        { opacity: 0, filter: soft ? 'none' : `blur(${repeat ? 1 : 3}px)` },
        { opacity: 1, filter: 'blur(0px)' },
      ], delay, soft ? 1 : repeat ? .85 : PREVIEW.clear / duration);
    }
    // The panel's own furniture (years, ticks, silhouette, waveform) settles a beat
    // after the text, so the panel assembles instead of appearing all at once.
    const furniture = preview.querySelector('.observation-artboard');
    if (furniture && !soft) {
      timeline.add(furniture, [
        { opacity: repeat ? .82 : 0, transform: repeat ? 'none' : 'translateY(6px)' },
        { opacity: 1, transform: 'none' },
      ], .1, repeat ? .9 : .72);
    }
    timeline.add(preview.querySelector('.preview-bottom'), [{ opacity: 0 }, { opacity: 1 }], soft ? 0 : .3, 1);
    preview.setAttribute('aria-busy', 'true');
    preview.dataset.reveal = 'focusing';
    approach = { timeline, start, duration, repeat, articleId, token };
    setApproach(0);
    tick(start);
    return duration;
  }
  function setApproach(progress) {
    focusProgress = unit(progress);
    if (progress >= 1) body.dataset.focus = 'settled';
  }
  function clearSelection() {
    clearApproach(); focusProgress = 1; previewRect = null; delete body.dataset.focus;
  }
  function interrupt() {
    clearApproach(); focusProgress = 1; body.dataset.focus = 'interrupted';
  }
  function finishPage() {
    if (!page) return;
    const current = page; page = null;
    current.timeline.cancel();
    setBackdrop(current.toFocus, isSoft());
    scroller.inert = false;
    delete reader.dataset.motion;
    body.dataset.reading = current.direction > 0 ? 'open' : 'closed';
    current.done?.();
  }
  function startPage(direction, done) {
    const soft = isSoft(), opening = direction > 0;
    const fromFocus = backdropFocus;
    // Closing midway or reopening during a close starts from the displayed pose.
    const pose = page || !opening ? getComputedStyle(reader) : null;
    const frames = dialogFrames(soft, opening, pose);
    page?.timeline.cancel();
    const timeline = createTimeline();
    timeline.add(reader, frames);
    reader.dataset.motion = opening ? 'opening' : 'closing';
    body.dataset.reading = reader.dataset.motion;
    scroller.inert = true;
    const toFocus = opening ? 1 : 0;
    const duration = dialogDuration(soft, opening) * Math.max(.32, Math.abs(toFocus - fromFocus));
    setBackdrop(fromFocus, soft);
    void getComputedStyle(reader, '::backdrop').backgroundColor;
    const timing = `${duration}ms cubic-bezier(.5,0,.5,1)`;
    backdrop.transition = `background-color ${timing}, backdrop-filter ${timing}`;
    Object.assign(backdrop, dialogBackdrop(toFocus, soft));
    page = { timeline, direction, fromFocus, toFocus, soft, start: performance.now(), duration, done };
    tick(page.start);
    onAnimate();
  }
  function openPage(_origin, done) {
    clearApproach();
    startPage(1, done);
  }
  function closePage(done) {
    if (page?.direction === -1) return;
    startPage(-1, done);
  }
  function tick(now) {
    if (approach) {
      const t = focusProgress === 1 ? 1 : unit((now - approach.start) / approach.duration);
      approach.timeline.seek(t);
      if (t === 1) { memory.complete(approach.token); clearApproach(); }
    }
    if (!page) return;
    const t = isSoft() && !page.soft ? 1 : unit((now - page.start) / page.duration);
    page.timeline.seek(t);
    backdropFocus = page.fromFocus + (page.toFocus - page.fromFocus) * smooth(t);
    if (t === 1) finishPage();
  }
  function paintFocus(ctx, point, visible = !point?.offscreen) {
    if (!point || reader.open || preview.hidden) return;
    const t = isSoft() ? 1 : focusProgress;
    const arrival = cue(t, .60, 1), gather = approachFrame(t).gather;
    const radius = 32 - 17 * gather + arrival * 3;
    if (visible && !isSoft()) {
      ctx.save(); ctx.translate(point.x, point.y); ctx.rotate(-Math.PI / 4 + gather * .22);
      ctx.strokeStyle = `rgba(114,219,255,${(.65 - arrival * .46).toFixed(3)})`; ctx.lineWidth = .75;
      for (const angle of [0, Math.PI]) {
        ctx.beginPath(); ctx.arc(0, 0, radius, angle + .20, angle + Math.PI * .68); ctx.stroke();
      }
      ctx.restore();
    }
    const extent = cue(t, .24, .72);
    if (!extent) return;
    previewRect ??= preview.getBoundingClientRect();
    const { left, top, width, height } = previewRect;
    const right = left + width, bottom = top + height;
    const beside = point.x < left - 12 || point.x > right + 12;
    const tip = beside
      ? { x: point.x < left ? left : right, y: top + height * .42 }
      : { x: left + width * .5, y: point.y < top + height / 2 ? top : bottom };
    const dx = tip.x - point.x, dy = tip.y - point.y;
    const endX = point.x + dx * extent, endY = point.y + dy * extent;
    const gap = Math.min(visible ? radius + 5 : 3, Math.abs(beside ? dx : dy) * .5);
    ctx.save();
    const gradient = ctx.createLinearGradient(point.x, point.y, tip.x, tip.y);
    gradient.addColorStop(0, `rgba(114,219,255,${(visible ? .32 - arrival * .17 : .48) * extent})`);
    gradient.addColorStop(1, visible ? 'rgba(196,217,234,.04)' : 'rgba(196,217,234,.14)');
    ctx.strokeStyle = gradient; ctx.lineWidth = visible ? .65 : .9;
    ctx.beginPath();
    if (beside) {
      const bend = Math.sign(dx) * Math.min(50, Math.abs(dx) * .45);
      ctx.moveTo(point.x + Math.sign(dx) * gap, point.y);
      ctx.bezierCurveTo(endX - bend, point.y, endX - bend * .9, endY, endX, endY);
    } else {
      const bend = Math.sign(dy) * Math.min(30, Math.abs(dy) * .45);
      ctx.moveTo(point.x, point.y + Math.sign(dy) * gap);
      ctx.bezierCurveTo(point.x, endY - bend, endX, endY - bend * .85, endX, endY);
    }
    ctx.stroke();
    if (point.offscreen) {
      ctx.translate(point.x, point.y);
      ctx.rotate(point.angle);
      ctx.strokeStyle = 'rgba(154,230,255,.86)'; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(-6, -4); ctx.lineTo(0, 0); ctx.lineTo(-6, 4); ctx.stroke();
    }
    ctx.restore();
  }
  return {
    beginApproach, setApproach, clearSelection, interrupt, tick, paintFocus,
    open: openPage, close: closePage,
    resize() {
      if (approach) {
        const current = approach, focus = focusProgress;
        beginApproach(current.start, current.articleId, current); setApproach(focus); tick(performance.now());
      }
      previewRect = preview.hidden ? null : preview.getBoundingClientRect();
      if (page) finishPage();
    },
  };
}
