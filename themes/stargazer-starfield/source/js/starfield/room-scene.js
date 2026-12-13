import { createTimeline, unit, smooth, ENTRANCE, TRAVEL_QUICK } from './motion.js';

// A flat illustration can dolly without distortion; the sky supplies the turn.
export function roomPassageFrames(rect, width, height) {
  const origin = { x: rect.width * .50, y: rect.height * .28 };
  const dx = width / 2 - (rect.left + origin.x), dy = height / 2 - (rect.top + origin.y);
  const endScale = 4;
  const frames = Array.from({ length: 97 }, (_, i) => {
    const offset = i / 96, progress = smooth(offset * ENTRANCE.duration / ENTRANCE.passage);
    // Perspective growth along a forward dolly, with no skew or rotation of the artwork.
    const scale = 1 / (1 - (1 - 1 / endScale) * progress);
    // The nearby frame slips left as the shared sky camera pans right.
    return { transform: `translate(${(dx - width * .10) * progress}px,${dy * progress}px) scale(${scale})`, opacity: 1,
      filter: `blur(${.35 * Math.sin(Math.PI * progress) ** 2}px)`, offset };
  });
  return { origin, frames };
}

// The app ticks the foreground and sky together, including the final handoff.
export function createRoom({
  onEnter, onProgress, onEntered, onReturnStart, onReturnProgress, onReturned,
  onMotion, startOutside = false,
  prepareEnter = () => {},
}) {
  const room = document.getElementById('room'), stage = document.getElementById('room-stage');
  const entry = document.getElementById('window-entry'), world = document.getElementById('world');
  const thought = document.getElementById('room-thought');
  const choice = new URLSearchParams(location.search).get('motion');
  const mode = choice === 'full' || choice === 'soft' ? choice : document.body.dataset.defaultMotion;
  const preference = matchMedia('(prefers-reduced-motion: reduce)');
  let flight = null, requestedSoft = mode === 'soft', short;

  function setMotion() {
    short = preference.matches || requestedSoft;
    document.body.dataset.motion = short ? 'soft' : 'full';
    onMotion(short);
    if (flight) finishFlight();
  }
  setMotion();
  preference.addEventListener('change', setMotion);

  function show(restoreFocus = true) {
    room.hidden = false;
    room.inert = false;
    world.inert = true;
    document.body.dataset.room = 'inside';
    onReturned();
    entry.disabled = false;
    if (thought) thought.disabled = false;
    stage.style.transform = '';
    room.style.opacity = '';
    if (restoreFocus) entry.focus({ preventScroll: true });
  }

  function passageTimeline() {
    const timeline = createTimeline();
    if (short) {
      // Swap the two still views at the dimmest point instead of speeding up
      // a large camera pan for people who asked for less motion.
      timeline.add(stage, [{ opacity: 1 }, { opacity: 0 }]);
      timeline.add(document.getElementById('sky'), [
        { opacity: 1 }, { opacity: 0, offset: .4 }, { opacity: 0, offset: .6 }, { opacity: 1 },
      ]);
      return timeline;
    }
    const rect = stage.getBoundingClientRect();
    const { origin, frames } = roomPassageFrames(rect, innerWidth, innerHeight);
    stage.style.transformOrigin = `${origin.x}px ${origin.y}px`;
    timeline.add(stage, frames);
    return timeline;
  }

  function enterSky() {
    if (flight || room.hidden) return;
    prepareEnter();
    // Read the room geometry before changing state, so entering does not force
    // a synchronous style/layout pass over the newly hidden interface.
    const timeline = passageTimeline();
    entry.disabled = true;
    if (thought) thought.disabled = true;
    room.inert = true;
    document.body.dataset.room = 'entering';
    const duration = short ? TRAVEL_QUICK : ENTRANCE.duration;
    flight = { timeline, start: performance.now(), duration, direction: 1 };
    timeline.play(flight.start, duration);
    onEnter(flight.start);
  }
  entry.onclick = enterSky;
  if (thought) thought.onclick = enterSky;
  for (const target of [entry, thought].filter(Boolean)) {
    for (const name of ['pointerenter', 'focus', 'touchstart']) target.addEventListener(name, () => { void prepareEnter(); }, { passive: true });
  }

  function returnHome() {
    if (flight || !room.hidden) return;
    room.hidden = false;
    room.inert = true;
    world.inert = true;
    entry.disabled = true;
    if (thought) thought.disabled = true;
    document.body.dataset.room = 'returning';
    const duration = short ? TRAVEL_QUICK : ENTRANCE.retreat;
    flight = { timeline: passageTimeline(), start: performance.now(), duration, direction: -1 };
    flight.timeline.play(flight.start, duration, -1);
    onReturnStart();
  }

  function finishFlight() {
    const { direction, timeline } = flight;
    flight = null;
    timeline.cancel();
    if (direction < 0) return show();
    room.hidden = true;
    world.inert = false;
    document.body.dataset.room = 'outside';
    onEntered();
  }

  function tick(now) {
    if (!flight) return;
    const progress = unit((now - flight.start) / flight.duration);
    const view = short ? Number(progress >= .5) : progress;
    if (flight.direction > 0) onProgress(view);
    else onReturnProgress(view);
    if (progress === 1) finishFlight();
  }

  window.addEventListener('keydown', event => {
    if (!flight || event.defaultPrevented || event.isComposing || event.key !== 'Escape') return;
    event.preventDefault();
    finishFlight();
  });
  window.addEventListener('resize', () => {
    if (!flight) return;
    flight.timeline.cancel();
    flight.timeline = passageTimeline();
    flight.timeline.play(flight.start, flight.duration, flight.direction);
  });
  if (startOutside) {
    room.hidden = true;
    room.inert = true;
    world.inert = false;
    document.body.dataset.room = 'outside';
  } else show(false);
  return {
    enter: enterSky,
    tick,
    returnHome,
    setSoft(value) { requestedSoft = value; setMotion(); },
    get active() { return !room.hidden; },
  };
}
