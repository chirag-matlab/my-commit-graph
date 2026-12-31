import { el } from './dom.js';
import { effects, springFrames } from './effects.js';
import { linesOf } from './lines.js';
import { timeOf, easeOf } from './motion.js';
import { laneX } from './rows.js';
import { scenes, timesOf } from './scenes.js';

/** Always a curve, because a browser cannot turn a straight line into one. */
function shapeOf({ role, lane }, rowLane, height) {
  const [x1, x2] = [role === 'down' ? rowLane : lane, role === 'up' ? rowLane : lane].map(laneX);
  const [y1, y2] = [role === 'down' ? height / 2 : 0, role === 'up' ? height / 2 : height];
  const bend = (y1 + y2) / 2;
  return `path("M${x1} ${y1}C${x1} ${bend} ${x2} ${bend} ${x2} ${y2}")`;
}
const colorOf = (node) => (node.classList.contains('own') ? 'var(--own)' : 'var(--grey-line)');

/**
 * Shows what an action did, as movement on top of the graph that is already there. Nothing waits for it, and it never moves the layout.
 * area: the box around the list. rowOf(node): the commit of a row on screen.
 */
export function replayer(area, list, rowOf) {
  const layer = el('div', { class: 'replay canvas', 'aria-hidden': 'true' });
  area.append(layer);
  let running = [];
  let leftovers = []; // pieces of the old graph inside the rows, until they are gone
  let waiting = null;

  function stop() {
    const all = running;
    running = [];
    for (const animation of all) animation.cancel();
    layer.replaceChildren();
    for (const node of leftovers.splice(0)) node.remove();
    area.classList.remove('replaying');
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

  const middleOf = ({ x, y, width, height }) => ({ x: x + width / 2, y: y + height / 2 });

  /** Remember what is on screen. topOf(sha): where the row of any commit is in the list, also when it is not drawn. shaOf(full): the commit a branch points to. */
  function look(topOf, shaOf) {
    const scrolled = list.scrollTop;
    const rows = new Map();
    const labels = new Map();
    const days = new Map([...list.querySelectorAll('.day')].map((node) => [node.textContent, { node, ...boxOf(node) }]));
    for (const node of list.querySelectorAll('.row')) {
      const { sha } = rowOf(node);
      const mark = node.querySelector('.copies-mark');
      rows.set(sha, { node, ...boxOf(node), text: boxOf(node.querySelector('.subject')), mark: mark && boxOf(mark), dot: middleOf(boxOf(node.querySelector('.dot'))) });
      for (const label of node.querySelectorAll('.pill')) {
        labels.set(label.dataset.ref ?? `${sha} ${label.className}`, { node: label, sha, lane: getComputedStyle(label).getPropertyValue('--lane'), ...boxOf(label) });
      }
    }
    const yOf = (sha) => { const top = topOf(sha); return top === undefined ? undefined : top - scrolled; };
    return { rows, labels, days, yOf, yOfLabel: (full) => yOf(shaOf(full)) };
  }

  /** The rows, lines and labels go to their new places. On top of that, scenes.js shows what the action did. */
  function play(before, after, all) {
    stop();
    const height = list.clientHeight;
    // Nobody should wait for steps that are out of sight.
    const inSight = (shas) => shas.filter((sha) => { const row = after.rows.get(sha); return row && row.y > -row.height && row.y < height; });
    const changes = { ...all, pushed: inSight(all.pushed), pulled: inSight(all.pulled) };
    const { kind, oldSha, labels, pushed } = changes;
    const [glide, travel] = ['--glide', '--travel'].map((name) => timeOf(area, name));
    if (!glide) return; // Reduce Motion
    const times = timesOf(kind, changes);
    const easing = easeOf(area);
    const move = (node, frames, options) => { running.push(node.animate(frames, { easing, fill: 'backwards', ...options })); };
    area.classList.add('replaying');

    const idOf = (sha) => oldSha.get(sha) ?? sha;
    const newSha = new Map([...oldSha].map(([now, old]) => [old, now]));
    const [oldLines, newLines] = [linesOf(before.graph), linesOf(after.graph, idOf)];
    const newNames = new Set([...newLines.values()].flatMap(({ pieces }) => pieces.map(({ line }) => line)));
    const oldLanes = new Map([...oldLines.values()].flatMap(({ pieces }) => pieces.map(({ line, lane }) => [line, lane])));
    const isNear = (from, to, rowHeight) => Math.abs(from - to) < height + rowHeight;
    const isInSight = (y) => y >= 0 && y <= height + 48;
    const travels = new Set(labels);
    // The column of the graph can get wider meanwhile. What floats over it moves along.
    const graphWidth = parseFloat(getComputedStyle(area).getPropertyValue('--graph-width'));
    const leftOf = (x) => `calc(var(--graph-width) + ${x - graphWidth}px)`;
    const put = (node, { x, y }) => { Object.assign(node.style, { left: leftOf(x), top: `${y}px` }); layer.append(node); return node; };

    // ---- the rows: first they make room, and later they close the gap of a commit that is gone ----
    const gone = [...before.rows].filter(([sha]) => after.yOf(newSha.get(sha) ?? sha) === undefined && sha !== 'WIP').map(([, row]) => row).filter(({ y, height: rowHeight }) => y <= height && y >= -rowHeight);
    const close = gone.length ? times.close : 0;
    const firstGone = Math.min(...gone.map(({ y }) => y));
    const isNew = (sha) => before.yOf(idOf(sha)) === undefined;
    const grown = close && isNew('WIP') ? after.rows.get('WIP')?.height ?? 0 : 0;
    const shiftOf = (old, y) => {
      const from = { transform: `translateY(${old - y}px)` };
      if (!close) return [[from, { transform: 'none' }], { duration: glide }];
      const [end, between] = [close + glide, { transform: `translateY(${old < firstGone ? 0 : old - y + grown}px)` }];
      return [[{ ...from, easing }, { ...between, offset: glide / end }, { ...between, offset: close / end, easing }, { transform: 'none' }], { duration: end, easing: 'linear' }];
    };
    const shift = (node, old, y, rowHeight) => { if ((old !== y || (close && old > firstGone)) && isNear(old, y, rowHeight)) move(node, ...shiftOf(old, y)); };

    // ---- the graph: the dot and the lines of a row go from their old lanes to the new ones ----
    const fresh = [];   // pieces of lines that were not there
    const filling = []; // lines and dots of commits that waited on the remote
    function moveGraph(sha, { node, y, height: rowHeight }, old) {
      const [was, is] = [oldLines.get(idOf(sha)), newLines.get(idOf(sha))];
      const drawing = node.querySelector('.graph svg');
      const oldDrawing = old?.node.querySelector('.graph svg');
      const find = (from, { role, lane }) => from.querySelector(`[data-piece="${role} ${lane}"]`);
      const rowLane = was?.lane ?? is.lane;
      const leave = (part, options = { duration: glide }) => {
        const copy = part.cloneNode(true);
        drawing.prepend(copy);
        leftovers.push(copy);
        move(copy, [{ opacity: 1 }, { opacity: 0 }], { fill: 'both', ...options });
      };
      const kept = new Set();
      const bottomOf = ({ role }) => y + (role === 'up' ? rowHeight / 2 : rowHeight);
      for (const piece of is.pieces) {
        const path = find(drawing, piece);
        // When a commit is gone, the line of another one goes on in its place.
        const same = was?.pieces.find(({ role, line }) => role === piece.role && line === piece.line)
          ?? was?.pieces.find(({ role, line, lane }) => role === piece.role && lane === piece.lane && !newNames.has(line));
        if (same) kept.add(same);
        const from = same ?? (oldLanes.has(piece.line) && { ...piece, lane: oldLanes.get(piece.line) });
        if (!from) { fresh.push({ path, y: bottomOf(piece) }); continue; }
        if (from.lane !== piece.lane || rowLane !== is.lane) move(path, [{ d: shapeOf(from, rowLane, rowHeight) }, { d: shapeOf(piece, is.lane, rowHeight) }], { duration: glide });
        const oldPath = same && oldDrawing && find(oldDrawing, same);
        if (!oldPath) continue;
        if (oldPath.matches('.waits') && path.matches('.own:not(.waits)')) filling.push({ y: bottomOf(piece), play: (options) => { grow(path, options); leave(oldPath, options); } });
        else if (colorOf(oldPath) !== colorOf(path)) move(path, [{ stroke: colorOf(oldPath) }, {}], { duration: glide });
      }
      if (!oldDrawing) return;
      for (const piece of was.pieces) if (!kept.has(piece)) leave(find(oldDrawing, piece), close ? { delay: close - 140, duration: 160 } : undefined);
      const [oldHalo, halo] = [oldDrawing, drawing].map((from) => from.querySelector('.halo'));
      if (oldHalo && !halo) leave(oldHalo, { delay: was.lane === is.lane ? times.label : 0, duration: glide });
      if (halo && !oldHalo) move(halo, [{ opacity: 0 }, {}], { delay: times.label + glide, duration: glide });
      const across = laneX(was.lane) - laneX(is.lane);
      if (across) for (const part of drawing.querySelectorAll('.dot, .halo')) if (!leftovers.includes(part)) move(part, [{ transform: `translateX(${across}px)` }, { transform: 'none' }], { duration: glide });
      const [oldDot, dot] = [oldDrawing, drawing].map((from) => from.querySelector('.dot'));
      if (oldDot.matches('.dashed') && !dot.matches('.dashed')) filling.push({ y: y + rowHeight / 2 + 1, play: (options) => move(dot, [{ fill: 'var(--gutter)', strokeDasharray: '3 2' }, {}], options) });
      else if (colorOf(oldDot) !== colorOf(dot)) move(dot, [{ stroke: colorOf(oldDot), ...(dot.matches('.hollow') ? {} : { fill: colorOf(oldDot) }) }, {}], { duration: glide });
    }
    /** A line grows up from the older commit. */
    function grow(path, options) {
      const length = path.getTotalLength();
      const dash = (offset) => ({ strokeDasharray: `${length} ${length}`, strokeDashoffset: offset });
      move(path, path.matches('.waits') ? [{ opacity: 0 }, {}] : [dash(-length), dash(0)], { ...options, easing: 'linear' });
    }

    // ---- everything else in a row ----
    const [losing, winning] = [before, after].map(({ labels: all }) => new Set([...travels].map((full) => all.get(full)?.sha)));
    /** Room is made before a label arrives, and closes after it has left. */
    const slide = (node, sha, from, to) => {
      const delay = losing.has(idOf(sha)) ? times.label + 80 : winning.has(sha) ? Math.max(0, times.label - 240) : 0;
      if (from !== to) move(node, [{ transform: `translateX(${from - to}px)` }, { transform: 'none' }], { delay, duration: glide });
    };
    const recolor = (node, from, to, under, options) => { if (from && to && from !== to) move(node, [{ backgroundColor: `color-mix(in srgb, ${from} 24%, ${under})` }, {}], options); };

    for (const [sha, row] of after.rows) {
      const oldRow = before.rows.get(idOf(sha));
      moveGraph(sha, row, oldRow);
      if (isNew(sha)) {
        // The lines stay whole: only what belongs to the new commit itself comes in.
        for (const part of row.node.children) if (!part.matches('.graph')) move(part, [{ opacity: 0 }, {}], { delay: times.dot, duration: 200 });
        for (const part of row.node.querySelectorAll('.dot, .halo')) move(part, [{ opacity: 0, transform: 'scale(0)' }, { opacity: 1, transform: 'scale(1.25)', offset: .7 }, {}], { delay: times.dot, duration: 200 });
      } else shift(row.node, before.yOf(idOf(sha)), row.y, row.height);
      if (!oldRow) continue;
      slide(row.node.querySelector('.subject'), sha, oldRow.text.x, row.text.x);
      if (oldRow.mark && row.mark) slide(row.node.querySelector('.copies-mark'), sha, oldRow.mark.x, row.mark.x);
    }

    // From the oldest to the newest, the way commits are added to a branch.
    const inOrder = (pieces) => pieces.filter(({ y }) => isInSight(y)).sort((a, b) => b.y - a.y);
    const [lineStart, lineEnd] = times.line;
    inOrder(fresh).forEach(({ path }, i, { length }) => grow(path, { delay: lineStart + i * (lineEnd - lineStart) / length, duration: (lineEnd - lineStart) / length }));
    inOrder(filling).forEach((piece, i, { length }) => piece.play({ delay: i * times.fill / length, duration: times.fill / length }));

    // ---- what is not in the list any more goes to its new place, or fades ----
    function letGo(old, y) {
      if (old.y > height || old.y < -old.height) return;
      old.node.removeAttribute('id');
      Object.assign(old.node.style, { top: `${old.y}px`, width: `${old.width}px` });
      for (const label of old.node.querySelectorAll('[data-ref]')) if (travels.has(label.dataset.ref)) label.style.visibility = 'hidden';
      layer.append(old.node);
      if (y !== undefined && isNear(old.y, y, old.height)) move(old.node, [{ transform: 'none' }, { transform: `translateY(${y - old.y}px)` }], { duration: glide, fill: 'both' });
      else if (close && gone.includes(old)) { // the scene takes it apart, and its lines stay until the gap closes
        old.node.classList.add('is-leaving');
        move(old.node, [{ transform: 'none' }, { transform: `translateY(${grown}px)` }], { duration: glide, fill: 'both' });
        move(old.node, [{ opacity: 1 }, { opacity: 0 }], { delay: close, duration: glide, fill: 'both' });
      } else move(old.node, [{ opacity: 1 }, { opacity: 0, transform: 'scale(.96)' }], { duration: glide, fill: 'both' });
    }
    for (const [sha, old] of before.rows) {
      const now = newSha.get(sha) ?? sha;
      if (!after.rows.has(now)) letGo(old, after.yOf(now));
    }
    for (const [text, { node, y, height: dayHeight }] of after.days) {
      const old = before.days.get(text);
      if (!old) move(node, [{ opacity: 0 }, {}], { delay: glide / 2, duration: glide });
      else shift(node, old.y, y, dayHeight);
    }
    for (const [text, old] of before.days) if (!after.days.has(text)) letGo(old);

    // ---- labels ----
    const within = (y) => Math.max(-40, Math.min(y, height + 8)); // what is off screen comes from, or goes to, the edge
    const placeLabel = (label, { x, y, width }) => {
      const copy = label.cloneNode(true);
      copy.removeAttribute('id');
      copy.style.width = `${width}px`;
      return put(copy, { x, y });
    };
    for (const [key, now] of after.labels) {
      if (travels.has(key) || !before.rows.has(idOf(now.sha))) continue;
      const old = before.labels.get(key);
      if (!old || old.sha !== idOf(now.sha)) { move(now.node, [{ opacity: 0 }, {}], { delay: losing.has(idOf(now.sha)) ? times.label + glide : glide / 2, duration: glide }); continue; }
      slide(now.node, now.sha, old.x, now.x);
      recolor(now.node, old.lane, now.lane, 'transparent', { duration: glide });
    }
    for (const [key, old] of before.labels) {
      const row = after.rows.get(newSha.get(old.sha) ?? old.sha);
      if (travels.has(key) || after.labels.has(key) || !row) continue; // without its row it fades together with that
      const down = row.y - before.rows.get(old.sha).y;
      move(placeLabel(old.node, old), [{ opacity: 1 }, { opacity: 0, transform: `translateY(${down}px)` }], { duration: glide, fill: 'both' });
    }
    for (const full of labels) {
      const [old, now] = [before.labels.get(full), after.labels.get(full)];
      const shown = now ?? old;
      if (!shown) continue;
      const start = old ?? { x: shown.x, y: within(before.yOfLabel(full) ?? height) };
      const end = now ?? { x: shown.x, y: within(after.yOfLabel(full) ?? height) };
      const copy = placeLabel(shown.node, { ...end, width: shown.width });
      const [x, y] = [start.x - end.x, start.y - end.y];
      const duration = times.bounce || (times.label ? glide : travel);
      // While it waits it goes down with its row, which makes room for the new commit.
      const row = old && after.yOf(newSha.get(old.sha) ?? old.sha);
      const waits = !old || !times.label ? 0 : row === undefined ? grown : within(row) - before.rows.get(old.sha).y;
      if (waits) move(copy, [{ transform: `translate(${x}px, ${y}px)` }, { transform: `translate(${x}px, ${y + waits}px)` }], { duration: glide, fill: 'both' });
      recolor(copy, old?.lane, now?.lane, 'var(--page)', { duration: times.label + duration });
      const frames = times.bounce ? springFrames(x, y + waits) : [{ transform: `translate(${x}px, ${y + waits}px)` }, { transform: 'none' }];
      move(copy, frames, { delay: times.label, duration, fill: waits ? 'forwards' : 'both', easing: times.bounce ? 'linear' : easing });
      if (now) move(now.node, [{ opacity: 0 }, { opacity: 0 }], { duration: times.label + duration });
    }

    const anyDot = after.rows.values().next().value?.dot;
    const place = (sha) => after.rows.get(sha)?.dot ?? { x: before.rows.get(sha)?.dot.x ?? anyDot.x, y: within(before.rows.has(sha) && after.yOf(sha) === undefined ? before.rows.get(sha).dot.y + grown : after.yOf(sha) ?? 0) };
    const labelsIn = Map.groupBy(after.labels.values(), ({ node }) => node.closest('.row'));
    const remote = labels.map((full) => before.labels.get(full)).find((label) => label && pushed.length);
    if (anyDot && (kind !== 'push' || pushed.length)) scenes[kind]?.({
      changes, rows: after.rows, leaving: close ? gone : [], grown, isNewWork: isNew('WIP'), stats: before.stats, width: list.clientWidth, move, place,
      below: (remote && after.rows.get(remote.sha)?.dot) ?? (pushed.length < all.pushed.length ? { ...place(pushed[0]), y: height + 8 } : undefined),
      rightOf: ({ node, text }) => Math.max(text.x + text.width, ...(labelsIn.get(node) ?? []).map(({ x, width }) => x + width)),
      between: (a, b) => [...after.rows.values()].filter(({ y }) => y >= Math.min(a.y, b.y) && y <= Math.max(a.y, b.y)),
      fx: effects(put, move),
    });

    const mine = running;
    Promise.allSettled(mine.map(({ finished }) => finished)).then(() => { if (running === mine) stop(); });
  }

  return { look, play, stop, afterwards };
}
