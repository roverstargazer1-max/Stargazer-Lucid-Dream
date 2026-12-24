import { captureReadingPosition, restoreReadingPosition } from './reader-navigation.js';

const preference = 'starfield.readerZoomPercent';

export function setupReaderZoom(reader, scroller) {
  const slider = reader.querySelector('#reader-zoom');
  const value = reader.querySelector('#reader-zoom-value');
  const toggle = reader.querySelector('#reader-zoom-toggle');
  const panel = reader.querySelector('#reader-zoom-panel');
  const defaultZoom = matchMedia('(pointer: coarse)').matches ? Number(slider.defaultValue) : 85;

  function apply() {
    reader.style.setProperty('--reader-scale', slider.valueAsNumber / 100);
    value.textContent = slider.value + '%';
    slider.setAttribute('aria-valuetext', value.textContent);
  }

  slider.valueAsNumber = defaultZoom;
  try {
    const saved = Number(localStorage.getItem(preference));
    if (Number.isInteger(saved) && saved >= Number(slider.min) && saved <= Number(slider.max)) {
      slider.valueAsNumber = saved;
    }
  } catch { /* Preferences are optional when browser storage is unavailable. */ }
  apply();

  function changeZoom() {
    const position = captureReadingPosition(scroller);
    apply();
    restoreReadingPosition(scroller, position);
  }

  function save() {
    try { localStorage.setItem(preference, slider.value); } catch { /* Zoom still works for this visit. */ }
  }
  slider.addEventListener('input', changeZoom);
  slider.addEventListener('change', save);
  reader.querySelector('#reader-zoom-reset').addEventListener('click', () => {
    slider.valueAsNumber = defaultZoom;
    changeZoom();
    save();
  });

  function placePanel() {
    // Keep the slider stationary during a drag, even as the book edges move.
    const button = toggle.getBoundingClientRect();
    panel.style.setProperty('--zoom-panel-right', innerWidth - button.right + 'px');
    panel.style.setProperty('--zoom-panel-top', button.bottom + 2 + 'px');
  }
  panel.addEventListener('beforetoggle', event => {
    if (event.newState === 'open') placePanel();
  });
  window.addEventListener('resize', () => {
    if (panel.matches(':popover-open')) placePanel();
  });
}
