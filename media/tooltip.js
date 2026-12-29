import { el, tips } from './dom.js';
import { show } from './motion.js';

const WAIT_MS = 400;
const LEAVE_MS = 80;   // time to move the pointer onto the tooltip
const RECENT_MS = 300; // after a tooltip was open, the next one opens at once
const GAP = 6;
const EDGE = 4;

const node = el('div', { class: 'tooltip moves', role: 'tooltip', id: 'tooltip', hidden: true });
document.body.append(node);
let item = null;     // what the pointer or the keyboard is on
let openFor = null;  // the item the tooltip is open for
let muted = null;    // an item that was clicked says nothing until the pointer leaves it
let leftOn = null;   // what had the focus when the window lost it
let pointer = { x: 0, y: 0 };
let closedAt = -RECENT_MS;
let waiting;
let leaving;

const itemAt = (target) => {
  for (let at = target; at instanceof Element; at = at.parentElement) if (tips.has(at)) return at;
  return null;
};
const isCut = (anchor) => [anchor, ...anchor.querySelectorAll('*')].some((part) => part.clientWidth && part.scrollWidth > part.clientWidth);

/** What an item says, or null when it has nothing to add. */
function tipOf(anchor) {
  const tip = tips.get(anchor);
  const says = typeof tip === 'function' ? tip() : tip;
  return says && !(says.onlyIfCut && !isCut(anchor)) ? says : null;
}

function fill({ title, key, text, note, nodes }) {
  node.replaceChildren(...[
    title && el('p', { class: 'tooltip-title' }, title, key && el('kbd', {}, key)),
    text && el('p', {}, text),
    ...(nodes ?? []),
    note && el('p', { class: 'quiet' }, note),
  ].filter(Boolean));
}

function place(anchor, { side, passThrough }) {
  const box = anchor.getBoundingClientRect();
  node.style.left = node.style.top = '0px'; // the old place would limit the width
  const { offsetWidth: width, offsetHeight: height } = node;
  let left = passThrough ? pointer.x + GAP : box.left;
  let top = box.bottom + GAP;
  if (side && box.right + GAP + width <= innerWidth - EDGE) [left, top] = [box.right + GAP, box.top];
  else if (side && box.left - GAP - width >= EDGE) [left, top] = [box.left - GAP - width, box.top];
  else {
    const { top: above, bottom } = (side && anchor.closest('.menu') || anchor).getBoundingClientRect(); // never over other menu items
    top = bottom + GAP + height > innerHeight - EDGE && above - GAP - height >= EDGE ? above - GAP - height : bottom + GAP;
  }
  top = Math.min(top, innerHeight - EDGE - height);
  node.style.left = `${Math.max(EDGE, Math.min(left, innerWidth - width - EDGE))}px`;
  node.style.top = `${Math.max(EDGE, top)}px`;
}

function open(anchor) {
  const tip = tipOf(anchor);
  if (!tip) return;
  if (openFor && openFor !== anchor) openFor.removeAttribute('aria-describedby');
  openFor = anchor;
  node.classList.toggle('passes-through', Boolean(tip.passThrough || tip.side));
  fill(tip);
  show(node, true);
  place(anchor, tip);
  anchor.setAttribute('aria-describedby', 'tooltip');
  redraws.observe(document.body, { childList: true, subtree: true });
}

/** Close it. Returns true when one was open. */
export function closeTooltip() {
  clearTimeout(waiting);
  clearTimeout(leaving);
  if (!openFor) return false;
  redraws.disconnect();
  openFor.removeAttribute('aria-describedby');
  openFor = null;
  closedAt = performance.now();
  show(node, false);
  return true;
}

/** Rows are made again on each redraw. The new one in the same place takes over. */
const current = (anchor) => (anchor.isConnected ? anchor : anchor.id && document.getElementById(anchor.id));
const redraws = new MutationObserver((changes) => {
  if (!openFor || changes.every(({ target }) => node.contains(target))) return;
  const now = current(openFor);
  if (now === openFor) return;
  if (now && tips.has(now)) open(item = now); else closeTooltip();
});

/** A row that was drawn again is still the same item. */
const isSame = (a, b) => a === b || Boolean(a?.id && a.id === b?.id);

function pointAt(next) {
  if (isSame(next, item)) {
    item = next;
    return clearTimeout(leaving);
  }
  if (!isSame(muted, next)) muted = null;
  item = next;
  clearTimeout(waiting);
  clearTimeout(leaving);
  if (!next) { leaving = setTimeout(closeTooltip, node.classList.contains('passes-through') ? 0 : LEAVE_MS); return; }
  const wasOpen = closeTooltip();
  if (muted) return;
  const isRow = tipOf(next)?.passThrough;
  const isRecent = wasOpen || performance.now() - closedAt < RECENT_MS;
  waiting = setTimeout(() => {
    const now = current(next);
    if (now && isSame(item, next)) open(item = now);
  }, isRecent && !isRow ? 0 : WAIT_MS);
}

function silence() {
  closeTooltip();
  muted = item;
}

export function startTooltips() {
  addEventListener('pointermove', (event) => {
    pointer = { x: event.clientX, y: event.clientY };
    if (event.pointerType === 'touch') return;
    if (node.contains(event.target)) return clearTimeout(leaving);
    pointAt(event.buttons ? null : itemAt(event.target));
  });
  document.documentElement.addEventListener('pointerleave', () => pointAt(null));
  addEventListener('focusin', (event) => {
    const focused = itemAt(event.target);
    const isReturn = event.target === leftOn; // the window came back, the user did not move
    leftOn = null;
    if (!focused || isReturn || isSame(focused, muted) || focused !== event.target || !focused.matches(':focus-visible') || tipOf(focused)?.passThrough) return;
    item = focused;
    clearTimeout(waiting);
    open(focused);
  });
  addEventListener('focusout', (event) => { if (event.target === openFor) closeTooltip(); });
  for (const type of ['pointerdown', 'contextmenu', 'dragstart']) addEventListener(type, silence, true);
  addEventListener('scroll', (event) => { if (!node.contains(event.target)) closeTooltip(); }, true);
  addEventListener('blur', () => { leftOn = document.activeElement; closeTooltip(); });
  addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && closeTooltip()) { // the first Esc closes only the tooltip
      event.preventDefault();
      event.stopImmediatePropagation();
    } else if (event.key !== 'Tab' && event.key !== 'Shift') silence();
  }, true);
}
