import { el, svg } from './dom.js';

/**
 * What each action looks like, on top of the rows that move. All times are milliseconds from the start.
 * The six were chosen by the owner, step by step. Change the order of things here only together with them.
 */
const PUSH = { start: 60, step: 430, all: 1290, tight: 180 };
const PULL = { fill: 520, spark: 900, step: 110, all: 440 };
const MAX_FILES = 3;
const TYPE_STAGGER = 60;

const pushStep = (count) => Math.min(PUSH.step, PUSH.all / count);
const pushEnd = (count) => PUSH.start + count * pushStep(count);

/**
 * When the rows, lines and labels move. line: when new lines grow. dot: when a new commit appears. label: when a label leaves.
 * bounce: how long a label jumps, instead of sliding. close: when the gap of a deleted commit closes. fill: how long pulled commits take to fill.
 */
export function timesOf(kind, { pushed }) {
  return {
    line: [160, 480], dot: 160, label: 0, bounce: 0, close: 0, fill: PULL.fill,
    ...{
      copy: { line: [440, 680], dot: 640, label: 560, bounce: 800 },
      revert: { line: [200, 420], dot: 360, label: 220, bounce: 780 },
      keep: { line: [420, 620], dot: 580, label: 1120, close: 1120 },
      delete: { label: 600, close: 600 },
      pull: { label: 600 },
      push: { label: pushEnd(pushed.length || 1) - 110 },
    }[kind],
  };
}

/**
 * stage: { changes, rows, leaving, stats, place(sha), rightOf(row), between(a, b), width, move, fx }
 *   rows: Map of commit to its row now. leaving: the rows of deleted commits, which are still in the layer. place: the dot of a commit, at the edge when it is off screen.
 */
export const scenes = { copy, revert, keep, delete: remove, pull, push };

const subjectOf = ({ node }) => node.querySelector('.subject');
const known = (rows, shas) => shas.map((sha) => rows.get(sha)).filter(Boolean);

/** Spark, curved arrow, spark. The same message is typed, and both commits glow. */
function copy({ changes: { trip, sources }, rows, place, fx }) {
  const [source, target] = [rows.get(trip.from), rows.get(trip.to[0])];
  if (source) fx.spark(source.dot, 60);
  if (source || target) fx.arrow(place(trip.from), place(trip.to[0]), { delay: 180, duration: 480, until: 1450 });
  if (target) fx.spark(target.dot, 640);
  const targets = known(rows, trip.to);
  targets.forEach((row, i) => fx.type(subjectOf(row), row.text, { delay: 860 + Math.min(i, 5) * TYPE_STAGGER, duration: 500 }));
  fx.glow([...known(rows, sources), ...targets], 1360, 890);
}

/** The same words are typed again, "Revert" comes in front, and the numbers of the old commit change places on their way into the new one. */
function revert(stage) {
  const { changes: { trip }, rows, stats, move, fx } = stage;
  const [source, target] = [rows.get(trip.from), rows.get(trip.to[0])];
  const numbers = source && target && stats[trip.from];
  if (target) {
    typeInverse(target, stage);
    fx.spark(target.dot, numbers ? 2150 : 1120);
  }
  if (numbers) swapNumbers(numbers, source, target, stage);
  fx.glow([source, target].filter(Boolean), numbers ? 2200 : 1180, 720);

  function typeInverse(row) {
    const subject = subjectOf(row);
    const [, before, words] = subject.textContent.match(/^((?:Revert|Reapply) ")(.*)"$/) ?? [];
    if (!words) { fx.type(subject, row.text, { delay: 460, duration: 500 }); return; }
    const [prefix, same] = [el('span', {}, before), el('span', {}, words)];
    const box = fx.put(el('div', { class: 'replay-words' }, prefix, same), row.text);
    Object.assign(box.style, { width: `${row.text.width}px`, height: `${row.text.height}px` });
    const { width } = prefix.getBoundingClientRect();
    move(subject, [{ opacity: 0 }, { opacity: 0 }], { duration: 1140 });
    fx.visit(box, [{ opacity: 1 }, { opacity: 1 }], { duration: 1140 });
    fx.type(same, row.text, { delay: 460, duration: 380 });
    move(same, [{ transform: 'none' }, { transform: `translateX(${width}px)` }], { delay: 900, duration: 220, easing: 'ease-in-out', fill: 'both' });
    move(prefix, [{ opacity: 0, color: 'var(--own)' }, { opacity: 1, color: 'var(--own)' }], { delay: 970, duration: 150, fill: 'both' });
  }
}

function swapNumbers({ added, deleted }, source, target, { rightOf, between, width, move, fx }) {
  const BIG = 1.7;
  const [plus, more, minus, less] = ['+', added, '−', deleted].map((text) => el('span', {}, String(text)));
  const box = fx.put(el('div', { class: 'replay-numbers' }, plus, more, minus, less), { x: 0, y: source.text.y });
  box.style.lineHeight = `${source.text.height}px`;
  const [plusWide, moreWide, minusWide, lessWide] = [...box.children].map((node) => node.getBoundingClientRect().width);
  const [first, gap] = [plusWide + 1, 8];
  const minusAt = [first + moreWide + gap, first + lessWide + gap];
  const wide = minusAt[0] + minusWide + 1 + lessWide;
  const inSight = (x, scale) => Math.max(0, Math.min(x, width - wide * scale - 8));
  const from = inSight(rightOf(source) + 14, 1);
  const to = inSight(rightOf(target) + 14, 1);
  const free = inSight(Math.max(...between(source, target).map(rightOf)) + 20, BIG); // beside the messages, not over them
  const up = target.text.y - source.text.y;

  // They appear, go right and then up, wait there while they change, and land. They are only ever in one place.
  const [start, end] = [860, 2870];
  const at = (time, x, y, scale, more = {}) => ({ offset: (time - start) / (end - start), transform: `translate(${x}px, ${y}px) scale(${scale})`, opacity: 1, easing: 'ease-in-out', ...more });
  fx.visit(box, [
    at(860, from, 0, 1, { opacity: 0 }), at(1000, from, 0, 1.35), at(1140, from, 0, 1, { easing: 'ease-in' }), at(1270, from + (free - from) * .8, up * .12, 1.3, { easing: 'ease-out' }),
    at(1420, free, up / 2, BIG), at(1930, free, up / 2, BIG), at(2170, to, up, 1), at(2270, to, up, 1.25), at(2370, to, up, 1), at(2590, to, up, 1), at(2870, to, up, 1, { opacity: 0 }),
  ], { delay: start, duration: end - start });

  const swap = { delay: 1430, duration: 330, easing: 'ease-in-out', fill: 'both' };
  const cross = (node, x0, x1, y) => move(node, [{ transform: `translateX(${x0}px)` }, { transform: `translate(${(x0 + x1) / 2}px, ${y}px)` }, { transform: `translateX(${x1}px)` }], swap);
  cross(more, first, minusAt[1] + minusWide + 1, -11);
  cross(less, minusAt[0] + minusWide + 1, first, 11);
  cross(minus, ...minusAt, 0);
  // White on the way: a number has the color of the sign beside it, and none while it has no sign.
  const recolor = (node, old, now) => move(node, [{ color: old }, { color: 'var(--ink)', offset: .32 }, { color: 'var(--ink)', offset: .79 }, { color: now }], { delay: 1140, duration: 760, easing: 'linear', fill: 'both' });
  recolor(more, 'var(--added)', 'var(--deleted)');
  recolor(less, 'var(--deleted)', 'var(--added)');
}

/** Everything of a row except its message, its lines and its dot. */
const restOf = ({ node }) => node.querySelectorAll('.labels, .copies-mark, .author, .age, .avatar, .under, .counts');

/** The message goes away letter by letter, then the dot, then the gap closes. */
function remove({ leaving, move, fx }) {
  for (const row of leaving) {
    fx.type(subjectOf(row), row.text, { delay: 0, duration: 520, isBack: true });
    for (const part of restOf(row)) move(part, [{ opacity: 1 }, { opacity: 0 }], { delay: 200, duration: 260, fill: 'both' });
    for (const dot of row.node.querySelectorAll('.dot, .halo')) move(dot, [{ transform: 'none' }, { transform: 'scale(0)' }], { delay: 460, duration: 160, fill: 'both' });
  }
}

/** The color runs out of the commit and up the branch, the files follow, and "Uncommitted changes" is typed on top. */
function keep({ changes: { trip }, rows, leaving, grown, isNewWork, stats, place, move, fx }) {
  const [from, to] = [place(trip.from), place('WIP')];
  const work = rows.get('WIP');
  for (const row of leaving) {
    for (const dot of row.node.querySelectorAll('.dot')) {
      move(dot, [{}, { fill: 'var(--gutter)', strokeDasharray: '3 2' }], { delay: 40, duration: 240, fill: 'both' });
      move(dot, [{ transform: 'none' }, { transform: 'scale(0)' }], { delay: 1020, duration: 160, fill: 'both' });
    }
    if (grown && !row.node.querySelector('[data-piece^="up"]')) { // the new line goes on through the row until the gap closes
      const link = svg('path', { d: `M0 ${-row.height / 2}V0` });
      fx.drawing({ x: row.dot.x, y: row.dot.y + grown }, link).classList.add('is-link');
      fx.visit(link, [{ opacity: 1 }, { opacity: 1, offset: .7 }, { opacity: 0 }], { delay: 620, duration: 720 });
    }
    for (const halo of row.node.querySelectorAll('.halo')) move(halo, [{ opacity: 1 }, { opacity: 0 }], { delay: 40, duration: 240, fill: 'both' });
    fx.type(subjectOf(row), { x: row.text.x, y: row.text.y + grown }, { delay: 520, duration: 480, isBack: true });
    for (const part of restOf(row)) move(part, [{ opacity: 1 }, { opacity: 0 }], { delay: 700, duration: 300, fill: 'both' });
  }
  fx.drop(from, to, { delay: 240, duration: 380 });
  const files = Math.max(1, Math.min(MAX_FILES, stats[trip.from]?.files ?? 1));
  for (let i = 0; i < files; i++) fx.file(from, to, { delay: 560 + i * 340 / files, duration: 440 });
  if (!work) return;
  fx.spark(work.dot, 1000);
  if (isNewWork) fx.type(subjectOf(work), work.text, { delay: 1080, duration: 480 });
  fx.glow([work], 1400, 550);
}

/** The commits fill one after the other, which the lines do. Then every one of them sparks, from the oldest to the newest. */
function pull({ changes: { pulled }, rows, fx }) {
  const arrived = known(rows, pulled).reverse();
  const step = Math.min(PULL.step, PULL.all / arrived.length);
  arrived.forEach((row, i) => fx.spark(row.dot, PULL.spark + i * step));
}

/** A small arrow climbs to each commit, which gets a check mark and sends one signal. Then the next one. */
function push({ changes: { pushed }, rows, place, below, fx }) {
  const step = pushStep(pushed.length);
  const gone = pushEnd(pushed.length) + 290;
  const isTight = step < PUSH.tight; // with many commits there is no time for the arrows and signals
  let last = below;
  pushed.forEach((sha, i) => {
    const row = rows.get(sha);
    const start = PUSH.start + i * step;
    const [from, to] = [last ?? place(sha), place(sha)];
    last = to;
    if (!row) return;
    const isNewest = i === pushed.length - 1;
    const [climb, stamp] = [step * .49, start + step * .47];
    const [right, up] = [to.x - from.x, to.y - from.y];
    const during = (time) => (time - start) / (gone + 280 - start);

    const trail = svg('path', { d: `M0 0L${right} ${up}`, pathLength: 1 });
    fx.drawing(from, trail).classList.add('is-trail');
    const line = (offset, opacity) => ({ strokeDasharray: '1 1', strokeDashoffset: offset, opacity });
    fx.visit(trail, [line(1, .55), { ...line(0, .55), offset: during(start + climb) }, { ...line(0, .55), offset: during(gone) }, line(0, 0)], { delay: start, duration: gone + 280 - start });
    if (!isTight && up < -20) {
      const tip = svg('path', { d: 'M-3 2L0 -1.500L3 2' });
      fx.drawing(from, tip).classList.add('is-tip');
      fx.visit(tip, [{ opacity: 0, transform: 'translate(0, -12px)' }, { opacity: 1, offset: .2 }, { opacity: 1, offset: .8 }, { opacity: 0, transform: `translate(${right}px, ${up + 9}px)` }], { delay: start, duration: climb, easing: 'ease-in-out' });
    }

    const mark = svg('g', {}, svg('circle', { class: 'is-filled', r: 8 }), svg('path', { class: 'is-check', d: 'M-3.700 0L-1.100 2.600L3.700 -3', pathLength: 1 }));
    fx.drawing(to, mark);
    const shown = (time) => (time - stamp) / (gone + 280 - stamp);
    const scale = (size, opacity = 1) => ({ transform: `scale(${size})`, opacity });
    fx.visit(mark, [scale(.6), { ...scale(1.12), offset: shown(stamp + 80) }, { ...scale(1), offset: shown(stamp + 150) }, { ...scale(1), offset: shown(gone) }, scale(.6, 0)], { delay: stamp, duration: gone + 280 - stamp });
    fx.visit(mark.lastChild, [{ strokeDasharray: '1 1', strokeDashoffset: 1 }, { strokeDasharray: '1 1', strokeDashoffset: 0 }], { delay: stamp, duration: 140 });
    if (isNewest) fx.ring(to, stamp + 30, { size: 35, duration: 500 });
    else if (!isTight) fx.ring(to, stamp + 30, { size: 20, duration: step * .47 });
  });
}
