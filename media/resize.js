import { el } from './dom.js';
import { buttonTip } from './texts.js';

const KEY_STEP = 40;
const MIN_HEIGHT = 160;
const MIN_ABOVE = 120; // the commit list always keeps a few rows

/** A line above the panel that changes its height. Drag it, or use the arrow keys. */
export function resizeHandle(panel, { height, onChange }) {
  const handle = el('div', { class: 'resize', role: 'separator', tabindex: '0', 'aria-orientation': 'horizontal', 'aria-label': 'Resize commit details', tip: buttonTip('resize') });
  const set = (wanted) => {
    const most = panel.parentElement.clientHeight - MIN_ABOVE;
    const next = Math.round(Math.max(MIN_HEIGHT, Math.min(wanted, most)));
    panel.style.setProperty('--details-height', `${next}px`);
    handle.setAttribute('aria-valuenow', String(next));
    return next;
  };
  if (height) panel.style.setProperty('--details-height', `${height}px`);

  handle.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
    const start = event.clientY;
    const before = panel.offsetHeight;
    const move = ({ clientY }) => set(before + start - clientY);
    handle.addEventListener('pointermove', move);
    handle.addEventListener('lostpointercapture', () => {
      handle.removeEventListener('pointermove', move);
      onChange(panel.offsetHeight);
    }, { once: true });
  });
  handle.addEventListener('keydown', (event) => {
    const step = { ArrowUp: KEY_STEP, ArrowDown: -KEY_STEP }[event.key];
    if (!step) return;
    event.preventDefault();
    onChange(set(panel.offsetHeight + step));
  });
  return handle;
}
