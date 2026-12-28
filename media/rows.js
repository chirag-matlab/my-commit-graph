import { el, svg, ago, fullDate, shortSha, avatar } from './dom.js';

export const ROW_HEIGHT = 28;
const LANE_WIDTH = 16;
const MAX_GRAPH_WIDTH = 260;
const COLORS = 8;
const MIDDLE = ROW_HEIGHT / 2;
const laneX = (lane) => 14 + lane * LANE_WIDTH;
const colorClass = (color) => `lane-${color % COLORS}`;

function line(fromLane, toLane, fromY, toY, color) {
  const x1 = laneX(fromLane);
  const x2 = laneX(toLane);
  const bend = (fromY + toY) / 2;
  const d = x1 === x2 ? `M${x1} ${fromY}V${toY}` : `M${x1} ${fromY}C${x1} ${bend} ${x2} ${bend} ${x2} ${toY}`;
  return svg('path', { d, class: colorClass(color) });
}

function dot(row, isHead) {
  const x = laneX(row.lane);
  const color = colorClass(row.color);
  if (row.stash) return svg('rect', { x: x - 5, y: MIDDLE - 5, width: 10, height: 10, rx: 2, class: `dot hollow ${color}` });
  const kind = row.sha === 'WIP' ? 'hollow dashed' : row.parents.length > 1 ? 'hollow' : '';
  const node = svg('circle', { cx: x, cy: MIDDLE, r: row.parents.length > 1 ? 4 : 5, class: `dot ${kind} ${color}` });
  return isHead ? svg('g', {}, svg('circle', { cx: x, cy: MIDDLE, r: 8.5, class: `halo ${color}` }), node) : node;
}

function drawing(row, isHead) {
  const lanes = [...row.pass, ...row.up, ...row.down].map(([lane]) => lane);
  const width = Math.min(laneX(Math.max(row.lane, ...lanes)) + 14, MAX_GRAPH_WIDTH);
  const visible = row.pass.filter(([lane]) => laneX(lane) <= MAX_GRAPH_WIDTH + 1);
  return svg('svg', { width, height: ROW_HEIGHT, 'aria-hidden': 'true' },
    ...visible.map(([lane, color]) => line(lane, lane, 0, ROW_HEIGHT, color)),
    ...row.up.map(([lane, color]) => line(lane, row.lane, 0, MIDDLE, color)),
    ...row.down.map(([lane, color]) => line(row.lane, lane, MIDDLE, ROW_HEIGHT, color)),
    dot(row, isHead));
}

function pill(ref) {
  const track = ref.track ? ` · ${ref.track}` : '';
  return el('span', {
    class: `pill ${ref.kind}${ref.current ? ' current' : ''}${ref.isCopy ? ' copy' : ''}`,
    title: `${ref.kind}: ${ref.name}${track}${ref.isCopy ? ' · same work and files, stored as a copy' : ''}`, 'data-drop': ref.kind === 'branch' ? ref.full : null,
  }, ref.name);
}

function changes(stats) {
  if (!stats || !(stats.added + stats.deleted)) return null;
  const total = stats.added + stats.deleted;
  const bar = el('span', { class: 'bar' }, el('i', { class: 'added' }), el('i', { class: 'deleted' }));
  // A log scale keeps small commits visible next to very large ones.
  bar.style.width = `${Math.min(48, 6 + Math.log2(total) * 4)}px`;
  bar.firstChild.style.flexGrow = stats.added;
  bar.lastChild.style.flexGrow = stats.deleted;
  const label = `${stats.files} files, ${stats.added} lines added, ${stats.deleted} lines deleted`;
  return el('span', { class: 'changes', title: label, role: 'img', 'aria-label': label }, String(stats.files), bar);
}

export function renderRow(row, index, view) {
  const refs = view.refsBySha.get(row.sha) ?? [];
  const classes = ['row'];
  if (row.sha === view.selected) classes.push('selected');
  if (row.sha === view.base) classes.push('base');
  if (view.matches && !view.matches.has(row.sha)) classes.push('dimmed');
  if (row.sha === 'WIP') classes.push('wip');
  const node = el('div', {
    class: classes.join(' '), draggable: row.sha === 'WIP' || row.stash ? null : 'true', id: `row-${index}`, role: 'option', 'data-index': index,
    'aria-selected': String(row.sha === view.selected), 'aria-setsize': view.rows.length, 'aria-posinset': index + 1,
  },
  el('div', { class: 'cell graph' }, drawing(row, row.sha === view.head.sha)),
  el('div', { class: 'cell message' },
    row.stash && el('span', { class: 'pill stash' }, row.stash),
    row.isFork && el('span', { class: 'pill stash', title: 'The branch was created from this commit' }, 'Branch starts here'),
    ...refs.map(pill),
    el('span', { class: 'subject', title: row.subject }, row.subject)),
  el('div', { class: 'cell author', title: row.email }, row.author && avatar(row.author), el('span', {}, row.author)),
  el('div', { class: 'cell date', title: row.time ? fullDate(row.time) : undefined }, row.time ? ago(row.time) : ''),
  el('div', { class: 'cell stat' }, changes(view.stats[row.sha])),
  el('div', { class: 'cell sha' }, row.sha === 'WIP' ? '' : shortSha(row.sha)));
  node.style.top = `${index * ROW_HEIGHT}px`;
  return node;
}

export function graphWidth(rows) {
  let widest = 0;
  for (const row of rows) for (const [lane] of [[row.lane], ...row.down, ...row.pass]) widest = Math.max(widest, lane);
  return Math.min(Math.max(laneX(widest) + 14, 80), MAX_GRAPH_WIDTH);
}
