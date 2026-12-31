import { el, svg } from './dom.js';

const RAYS = 8;
const LETTER_STEPS = 40; // a longer text is typed in bigger bites, so that it does not take longer
export const spring = (x) => (x >= 1 ? 1 : 1 - Math.exp(-7 * x) * Math.cos(6 * x));
const SPRING = Array.from({ length: 25 }, (_, i) => spring(i / 24));

/**
 * The small things that scenes.js puts over the graph. Places are in pixels of the layer.
 * put(node, { x, y }) places a node. move(node, frames, { delay, duration }) animates it.
 */
export function effects(put, move) {
  /** Something that is only there from its delay to its end. */
  const visit = (node, frames, options) => move(node, frames, { easing: 'linear', ...options, fill: 'none' });
  const drawing = (at, ...shapes) => put(svg('svg', { class: 'replay-drawing', width: 1, height: 1 }, ...shapes), at);

  function spark(at, delay) {
    const lines = Array.from({ length: RAYS }, (_, i) => svg('line', { x1: 8, x2: i % 2 ? 11 : 14 }));
    const node = drawing(at, ...lines.map((line, i) => svg('g', { transform: `rotate(${i * 360 / RAYS + 22})` }, line)));
    for (const line of lines) visit(line, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateX(8px)' }], { delay, duration: 420, easing: 'ease-out' });
    return node;
  }

  function ring(at, delay, { size, duration }) {
    const circle = svg('circle', { r: 9 });
    drawing(at, circle);
    visit(circle, [{ opacity: .8, r: '9px' }, { opacity: 0, r: `${size}px` }], { delay, duration, easing: 'ease-out' });
  }

  /** A curved arrow that draws itself, and fades later. */
  function arrow(from, to, { delay, duration, until }) {
    const [x0, y0, x1, y1] = [from.x + 10, from.y, to.x + 10, to.y];
    const bend = Math.max(x0, x1) + 24;
    const d = `M0 0C${bend - x0} 0 ${bend - x0} ${y1 - y0} ${x1 - x0} ${y1 - y0}`;
    const line = svg('path', { d, pathLength: 1 });
    drawing({ x: x0, y: y0 }, line);
    const head = put(el('div', { class: 'replay-head' }, svg('svg', { class: 'replay-drawing', width: 1, height: 1 }, svg('path', { d: 'M-6 -4.5L1 0L-6 4.5' }))), { x: x0, y: y0 });
    head.style.offsetPath = `path("${d}")`;
    const all = until + 350 - delay;
    const [drawn, fades] = [duration / all, (until - delay) / all];
    const easing = 'ease-in-out';
    visit(line, [{ strokeDasharray: '1 1', strokeDashoffset: 1, opacity: 1, easing }, { strokeDasharray: '1 1', strokeDashoffset: 0, opacity: 1, offset: drawn }, { strokeDasharray: '1 1', strokeDashoffset: 0, opacity: 1, offset: fades }, { strokeDasharray: '1 1', strokeDashoffset: 0, opacity: 0 }], { delay, duration: all });
    visit(head, [{ offsetDistance: '0%', opacity: 1, easing }, { offsetDistance: '100%', opacity: 1, offset: drawn }, { offsetDistance: '100%', opacity: 1, offset: fades }, { offsetDistance: '100%', opacity: 0 }], { delay, duration: all });
  }

  /** How wide a text is after each step of typing. */
  function widthsOf(node) {
    const text = node.firstChild;
    if (!text?.length) return [0, 0];
    const range = document.createRange();
    const steps = Math.min(text.length, LETTER_STEPS);
    return Array.from({ length: steps + 1 }, (_, i) => {
      if (!i) return 0;
      range.setStart(text, 0);
      range.setEnd(text, Math.round(i * text.length / steps));
      return Math.min(range.getBoundingClientRect().width, node.getBoundingClientRect().width);
    });
  }

  /** Type a text that is in the page, or take it away letter by letter. */
  function type(node, at, { delay, duration, isBack = false }) {
    const widths = widthsOf(node);
    const full = node.getBoundingClientRect().width;
    if (isBack) widths.reverse();
    const easing = 'steps(1, end)';
    move(node, widths.map((width) => ({ clipPath: `inset(-2px ${Math.max(0, full - width)}px -2px 0)`, easing })), { delay, duration, easing: 'linear', fill: isBack ? 'both' : 'backwards' });
    visit(put(el('div', { class: 'replay-caret' }), at), widths.map((width) => ({ opacity: 1, transform: `translateX(${width + 1}px)`, easing })), { delay, duration });
  }

  /** The commits and their rows light up together. */
  function glow(rows, delay, duration) {
    for (const { node } of rows) {
      const [light, dots] = [{ backgroundColor: 'color-mix(in srgb, var(--own) 34%, transparent)', offset: .5 }, node.querySelectorAll('.dot')];
      move(node, [{}, light, {}], { delay, duration, fill: 'none', easing: 'ease-in-out' });
      for (const dot of dots) move(dot, [{ filter: 'drop-shadow(0 0 0 var(--own))' }, { filter: 'drop-shadow(0 0 5px var(--own))' }, { filter: 'drop-shadow(0 0 0 var(--own))' }], { delay, duration, fill: 'none' });
    }
  }

  /** A sheet of paper that goes from one place to another, around the right side. */
  function file(from, to, { delay, duration }) {
    const sheet = put(el('div', { class: 'replay-file' }, svg('svg', { class: 'replay-drawing', width: 1, height: 1 }, svg('path', { d: 'M-6 -8H2L6 -4V8H-6z' }), svg('path', { d: 'M-3 0H3M-3 3.5H3' }))), { x: from.x + 20, y: from.y });
    const down = to.y - from.y;
    sheet.style.offsetPath = `path("M0 0C22 ${down * .2} 22 ${down * .8} ${to.x - from.x} ${down}")`;
    visit(sheet, [{ offsetDistance: '0%', opacity: 0 }, { opacity: 1, offset: .15 }, { opacity: 1, offset: .85 }, { offsetDistance: '100%', opacity: 0 }], { delay, duration, easing: 'ease-in-out' });
  }

  /** The color of a commit, on its way along the branch. */
  function drop(from, to, { delay, duration }) {
    const node = drawing(from, svg('circle', { class: 'is-filled', r: 5 }));
    visit(node, [{ opacity: 1, transform: 'none' }, { opacity: 1, transform: `translate(${to.x - from.x}px, ${to.y - from.y}px)` }], { delay, duration, easing: 'ease-in-out' });
  }

  return { put, visit, drawing, spark, ring, arrow, type, glow, file, drop };
}

/** The way of something that jumps from one place to another with a small bounce. */
export const springFrames = (x, y) => SPRING.map((at) => ({ transform: `translate(${x * (1 - at)}px, ${y * (1 - at)}px)` }));
