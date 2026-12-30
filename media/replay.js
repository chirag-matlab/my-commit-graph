import { el } from './dom.js';
import { icon } from './icons.js';
import { timeOf, easeOf } from './motion.js';

const STEP_MS = 60;       // between commits that change one after the other
const MAX_STEPS = 6;      // so that many commits do not take longer
const LEAVES_AT = .3;     // a commit first lifts off, where everyone can see which one it is
const LANDS_AT = .85;     // the part of the trip after which it has arrived
const BEND = 36;          // how far a trip swings to the right

/**
 * Shows what an action did, as movement on top of the graph that is already there. Nothing waits for it, and it never moves the layout.
 * area: the box around the list. rowOf(node): the commit of a row on screen.
 */
export function replayer(area, list, rowOf) {
  const layer = el('div', { class: 'replay canvas', 'aria-hidden': 'true' });
  area.append(layer);
  let running = [];
  let waiting = null;

  function stop() {
    const all = running;
    running = [];
    for (const animation of all) animation.cancel();
    layer.replaceChildren();
    const next = waiting;
    waiting = null;
    next?.();
  }

  /** Do this now, or when the movement has ended. Only the last one counts. */
  function afterwards(work) {
    if (running.length) waiting = work; else work();
  }

  const boxOf = (node) => {
    const [box, around] = [node.getBoundingClientRect(), layer.getBoundingClientRect()];
    return { x: box.left - around.left, y: box.top - around.top, width: box.width, height: box.height };
  };

  /** Remember what is on screen. topOf(sha): where the row of any commit is in the list, also when it is not drawn. shaOf(full): the commit a branch points to. */
  function look(topOf, shaOf) {
    const scrolled = list.scrollTop;
    const rows = new Map();
    const labels = new Map();
    for (const node of list.querySelectorAll('.row')) {
      const { sha } = rowOf(node);
      rows.set(sha, { node, ...boxOf(node), text: boxOf(node.querySelector('.subject')) });
      for (const label of node.querySelectorAll('[data-ref]')) labels.set(label.dataset.ref, { node: label, ...boxOf(label) });
    }
    const yOf = (sha) => { const top = topOf(sha); return top === undefined ? undefined : top - scrolled; };
    return { rows, labels, yOf, yOfLabel: (full) => yOf(shaOf(full)) };
  }

  function play(before, after, { oldSha, added, removed, pulled, labels, trip }) {
    stop();
    const [glide, travel, tripTime] = ['--glide', '--travel', '--trip'].map((name) => timeOf(area, name));
    if (!glide) return; // Reduce Motion
    const easing = easeOf(area);
    const move = (node, frames, options) => { running.push(node.animate(frames, { easing, fill: 'backwards', ...options })); };
    const height = list.clientHeight;
    const landed = new Set(trip?.to);
    const landing = tripTime * LANDS_AT;
    const glow = [{ backgroundColor: 'color-mix(in srgb, var(--own) 30%, transparent)' }, {}];

    for (const [sha, { node, y, height: rowHeight }] of after.rows) {
      const old = before.yOf(oldSha.get(sha) ?? sha);
      if (landed.has(sha)) {
        if (old === undefined) move(node, [{ opacity: 0 }, {}], { delay: landing, duration: tripTime - landing });
        move(node, glow, { delay: landing, duration: glide * 2, fill: 'none' });
      } else if (added.includes(sha) || old === undefined) {
        move(node, [{ opacity: 0, transform: 'translateY(-8px)' }, {}], { delay: glide / 2, duration: glide });
      }
      if (old !== undefined && old !== y && Math.abs(old - y) < height + rowHeight) move(node, [{ transform: `translateY(${old - y}px)` }, { transform: 'none' }], { duration: glide });
    }

    for (const sha of removed) {
      const old = before.rows.get(sha);
      if (!old || old.y > height || old.y < -old.height) continue;
      old.node.removeAttribute('id');
      old.node.style.top = `${old.y}px`;
      old.node.style.width = `${old.width}px`;
      layer.append(old.node);
      move(old.node, [{ opacity: 1 }, { opacity: 0, transform: 'scale(.96)' }], { duration: glide, fill: 'both' });
    }

    // From the oldest to the newest, the way they are added to the branch.
    pulled.filter((sha) => after.rows.has(sha)).reverse().forEach((sha, i) => {
      const { node } = after.rows.get(sha);
      const options = { delay: Math.min(i, MAX_STEPS) * STEP_MS, duration: glide };
      for (const dot of node.querySelectorAll('.dot.own')) move(dot, [{ fill: 'var(--gutter)', strokeDasharray: '3 2' }, {}], options);
      for (const line of node.querySelectorAll('path.own')) move(line, [{ strokeDasharray: '3 3' }, { strokeDasharray: '6 0' }], options);
    });

    const within = (y) => Math.max(-40, Math.min(y, height + 8)); // what is off screen comes from, or goes to, the edge
    const delay = trip ? Math.max(0, landing - travel) : 0; // a label arrives together with the commit
    for (const full of labels) {
      const [old, now] = [before.labels.get(full), after.labels.get(full)];
      const shown = now ?? old;
      if (!shown) continue;
      const start = old ?? { x: shown.x, y: within(before.yOfLabel(full) ?? height) };
      const end = now ?? { x: shown.x, y: within(after.yOfLabel(full) ?? height) };
      const copy = shown.node.cloneNode(true);
      copy.removeAttribute('id');
      Object.assign(copy.style, { left: `${end.x}px`, top: `${end.y}px`, width: `${shown.width}px` });
      layer.append(copy);
      move(copy, [{ transform: `translate(${start.x - end.x}px, ${start.y - end.y}px)` }, { transform: 'none' }], { delay, duration: travel, fill: 'both' });
      if (now) move(now.node, [{ opacity: 0 }, { opacity: 0 }], { duration: delay + travel });
    }

    if (trip) {
      const target = after.rows.get(trip.to[0]);
      const source = before.rows.get(trip.from);
      const stays = after.rows.get(trip.from); // a copy leaves the original where it is
      if (stays) move(stays.node, glow, { duration: landing, fill: 'none' });
      const x = (source ?? target)?.text.x ?? 0;
      const from = { x, y: within(before.yOf(trip.from) ?? 0) };
      const to = { x: target?.text.x ?? x, y: within(after.yOf(trip.to[0]) ?? 0) };
      const card = el('div', { class: `replay-card${trip.count > 1 ? ' is-many' : ''}` }, icon('branch'), el('span', {}, trip.count > 1 ? `${trip.count} commits` : trip.text));
      layer.append(card);
      const at = ({ x: left, y }, scale) => `translate(${left}px, ${y}px) scale(${scale})`;
      const lifted = { x: from.x + 6, y: (stays?.y ?? from.y) - 4 };
      const middle = { x: (lifted.x + to.x) / 2 + BEND, y: (lifted.y + to.y) / 2 };
      move(card, [
        { opacity: 0, transform: at(from, .94), offset: 0 }, { opacity: 1, offset: .12 }, { transform: at(lifted, 1.03), offset: LEAVES_AT }, { transform: at(middle, 1.03), offset: (LEAVES_AT + LANDS_AT) / 2 },
        { opacity: 1, transform: at(to, 1), offset: LANDS_AT }, { opacity: 0, transform: at(to, .96), offset: 1 },
      ], { duration: tripTime, easing: 'linear', fill: 'both' });
    }

    const mine = running;
    Promise.allSettled(mine.map(({ finished }) => finished)).then(() => { if (running === mine) stop(); });
  }

  return { look, play, stop, afterwards };
}
