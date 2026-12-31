import { el, svg, ago, fullDate, writtenOn, linesChanged, shortSha, avatar } from './dom.js';
import { icon } from './icons.js';
import { labelsOf } from './labels.js';

export const LOOKS = { compact: 28, timeline: 48 }; // the height of a row, as in tokens.css
export const HEADING_HEIGHT = 28;
const LANE_WIDTH = 16;
const COLORS = 8;
const COPIES_IN_TOOLTIP = 3;
export const DOT_ROOM = 14 + 2 * LANE_WIDTH; // a commit that is scrolled into sight shows two lines beside it
export const laneX = (lane) => 14 + lane * LANE_WIDTH;

/** The branch you are on has its own color, dashed where it waits to be pulled. Every other line is grey, and keeps its number so that it can light up. */
const lineOf = (color, isOwn) => (isOwn ? { class: isOwn === 'waits' ? 'own waits' : 'own' } : { class: `lane-${color % COLORS}`, 'data-line': color });

/** piece: its part in the row and its lane, so that replay.js finds it. */
function line(piece, fromLane, toLane, fromY, toY, color, isOwn) {
  const x1 = laneX(fromLane);
  const x2 = laneX(toLane);
  const bend = (fromY + toY) / 2;
  const d = x1 === x2 ? `M${x1} ${fromY}V${toY}` : `M${x1} ${fromY}C${x1} ${bend} ${x2} ${bend} ${x2} ${toY}`;
  return svg('path', { d, 'data-piece': piece, ...lineOf(color, isOwn) });
}

function dot(row, isHead, middle) {
  const x = laneX(row.lane);
  const { class: color, ...number } = lineOf(row.color, row.own);
  if (row.stash) return svg('rect', { x: x - 5, y: middle - 5, width: 10, height: 10, rx: 2, class: `dot hollow ${color}`, ...number });
  const kind = row.sha === 'WIP' || row.own === 'waits' ? 'hollow dashed' : row.parents.length > 1 ? 'hollow' : '';
  const node = svg('circle', { cx: x, cy: middle, r: row.parents.length > 1 ? 4 : 5, class: `dot ${kind} ${color}`, ...number });
  return isHead ? svg('g', {}, svg('circle', { cx: x, cy: middle, r: 8.5, class: `halo ${color}`, ...number }), node) : node;
}

function drawing(row, isHead, height) {
  const middle = height / 2;
  const lanes = [...row.pass, ...row.up, ...row.down].map(([lane]) => lane);
  const width = laneX(Math.max(row.lane, ...lanes)) + 14;
  const ownLast = (a, b) => Number(Boolean(a[2])) - Number(Boolean(b[2])); // the line of your branch is never under a grey one
  return svg('svg', { width, height, 'aria-hidden': 'true' },
    ...[...row.pass].sort(ownLast).map(([lane, color, isOwn]) => line(`pass ${lane}`, lane, lane, 0, height, color, isOwn)),
    ...[...row.up].sort(ownLast).map(([lane, color, isOwn]) => line(`up ${lane}`, lane, row.lane, 0, middle, color, isOwn)),
    ...[...row.down].sort(ownLast).map(([lane, color, isOwn]) => line(`down ${lane}`, row.lane, lane, middle, height, color, isOwn)),
    dot(row, isHead, middle));
}

/**
 * The number of the grey line at a point of a row: the line under the pointer, or else the line of the commit.
 * null means the branch you are on, which always has its color. x and y start at the corner of the row.
 */
export function lineAt(row, x, y, look) {
  const pieces = [[row.lane, row.color, row.own], ...row.pass, ...(y < LOOKS[look] / 2 ? row.up : row.down)];
  const [, color, isOwn] = pieces.find(([lane]) => Math.abs(laneX(lane) - x) <= LANE_WIDTH / 2) ?? pieces[0];
  return isOwn ? null : color;
}

const KINDS = { branch: 'Branch on this computer', remote: 'Branch on the remote', tag: 'Tag' };

/** Beside the name of the remote copy of your branch, while it has commits that you do not have. A click on it pulls. */
const pullLabel = (ref, count) => el('span', {
  class: 'pill own-remote to-pull', 'data-pull': true,
  tip: { title: count === 1 ? 'Pull it' : `Pull all ${count}`, text: `${ref.name} has ${count} ${count === 1 ? 'commit' : 'commits'} that your branch does not have yet.`, note: count === 1 ? null : 'To get only some, right-click a commit and choose Pull Up to Here.', passThrough: true },
}, icon('pull'), el('span', { class: 'pill-name' }, `${count} to pull`));

function label(ref, id, head, row) {
  const isOwnRemote = ref.kind === 'remote' && head.branch && ref.name.slice(ref.name.indexOf('/') + 1) === head.branch;
  const isOwn = ref.current || isOwnRemote || row.own;
  return el('span', {
    class: `pill${ref.current ? ' current' : ''}${isOwnRemote ? ' own-remote' : ''}${isOwn ? '' : ` lane-${row.color % COLORS}`}`, 'data-line': isOwn ? null : row.color, id, 'data-ref': ref.full, 'data-drop': ref.takesCommits ? ref.full : null,
    tip: { title: ref.name, text: ref.current ? 'The branch you are on.' : `${KINDS[ref.kind]}.`, note: ref.track && (ref.track === 'gone' ? 'It was deleted on the remote.' : `Compared with the remote: ${ref.track}.`), passThrough: true },
  }, icon(ref.kind === 'tag' ? 'tag' : 'branch'), el('span', { class: 'pill-name' }, ref.name));
}

/** The tooltip of a commit: everything the row leaves out. */
function commitTip(row, view) {
  if (row.sha === 'WIP') return { title: row.subject, text: row.conflicts ? 'Some files have conflicts. Click to see them, or right-click for what to do next.' : 'Work on this computer that is not in a commit yet.', passThrough: true };
  const copies = view.copiesBySha.get(row.sha) ?? [];
  const stats = view.stats[row.sha];
  const id = (sha, name) => el('p', { class: 'commit-id' }, el('span', { class: 'code-text' }, shortSha(sha)), el('span', { class: 'quiet' }, name));
  const more = copies.length + 1 - COPIES_IN_TOOLTIP;
  const written = writtenOn(row.written, row.time);
  const { name: branch, mergedInto } = row.branch ?? {};
  return {
    title: row.subject, passThrough: true,
    text: `${row.author}, ${fullDate(row.time)}`,
    nodes: [
      written && el('p', {}, written),
      ...(copies.length
        ? [el('p', { class: 'quiet' }, `Same work, stored as ${copies.length + 1} commits`), id(row.sha, view.copyNames[row.sha] ?? ''),
          ...copies.slice(0, COPIES_IN_TOOLTIP - 1).map(({ sha, name }) => id(sha, name)), more > 0 && el('p', { class: 'quiet' }, `and ${more} more`)]
        : [!row.stash && !row.isFork && el('p', { class: 'commit-id' }, el('span', { class: 'quiet' }, 'Branch'), el('span', {}, branch ?? 'not known, it was deleted or is not loaded yet')),
          mergedInto && el('p', { class: 'quiet' }, `Merged into ${mergedInto}`),
          el('p', { class: 'commit-id' }, el('span', { class: 'quiet' }, 'Commit ID'), el('span', { class: 'code-text' }, shortSha(row.sha)))]),
    ],
    note: row.own === 'waits' ? 'Not in your branch yet. Pull to get it.' : row.isMerge ? 'Merge commit. Click to see its files.' : row.stash ? 'Stash. Click to see its files.' : stats && linesChanged(stats),
  };
}

const count = (sign, value, kind) => el('span', { class: kind }, value ? `${sign}${value}` : '');

export function renderRow(row, index, view, isInTray) {
  const height = LOOKS[view.look];
  const isWip = row.sha === 'WIP';
  const copies = view.copiesBySha.get(row.sha)?.length;
  const stats = view.stats[row.sha];
  const classes = ['row', view.look];
  if (isInTray) classes.push('in-tray');
  if (row.sha === view.selected) classes.push('selected');
  if (row.sha === view.base) classes.push('base');
  if (view.matches && !view.matches.has(row.sha)) classes.push('dimmed');
  const id = `row-${index}`;

  const labels = [
    row.conflicts > 0 && el('span', { class: 'pill conflict' }, icon('warning'), el('span', { class: 'pill-name' }, `${row.conflicts} ${row.conflicts === 1 ? 'conflict' : 'conflicts'}`)),
    row.stash && el('span', { class: 'pill dashed' }, row.stash),
    row.isFork && el('span', { class: 'pill dashed' }, 'Branch starts here'),
    ...labelsOf(view.refsBySha.get(row.sha) ?? []).flatMap((ref, i) => [label(ref, `${id}-label-${i}`, view.head, row), ref.full === view.toPull?.full && row.own === 'waits' && pullLabel(ref, view.toPull.count)]),
  ].filter(Boolean);
  const subject = el('span', { class: `subject${row.isMerge ? ' merge' : ''}` }, row.subject);
  const labelBox = labels.length > 0 && el('span', { class: 'labels' }, ...labels);
  const mark = copies && el('span', { class: 'copies-mark quiet', 'aria-label': `and ${copies} more with the same work` }, `+${copies}`);
  const age = row.time ? ago(row.time) : '';

  const cells = view.look === 'compact'
    ? [el('div', { class: 'line' }, labelBox, subject, mark),
      el('div', { class: 'author quiet' }, row.author && avatar(row.author), el('span', { class: 'author-name' }, row.author)),
      el('div', { class: 'age quiet' }, age)]
    : [isWip ? el('span', { class: 'avatar empty' }) : avatar(row.author),
      el('div', { class: 'two-lines' }, el('div', { class: 'line' }, subject, labelBox, mark),
        el('div', { class: 'under quiet' }, isWip ? 'Only on your computer' : `${row.author}, ${age}`)),
      el('div', { class: 'counts', 'aria-hidden': 'true' }, ...(stats ? [count('+', stats.added, 'plus'), count('−', stats.deleted, 'minus')] : []))];

  const node = el('div', {
    class: classes.join(' '), draggable: isWip || row.stash ? null : 'true', id, role: 'option', 'data-index': index,
    'aria-selected': String(row.sha === view.selected), 'aria-setsize': view.rows.length, 'aria-posinset': index + 1,
    tip: () => commitTip(row, view),
  }, el('div', { class: 'graph' }, drawing(row, row.sha === view.head.sha, height)), ...cells);
  node.style.top = `${view.place.top(index)}px`;
  return node;
}

export function renderHeading(text, index, view) {
  const node = el('div', { class: 'day', 'aria-hidden': 'true' }, text);
  node.style.top = `${view.place.top(index) - HEADING_HEIGHT}px`;
  return node;
}

/** The width that all lines need. The column can be narrower, and then it scrolls sideways. */
export function graphWidth(rows) {
  let widest = 0;
  for (const row of rows) for (const [lane] of [[row.lane], ...row.down, ...row.pass]) widest = Math.max(widest, lane);
  return Math.max(laneX(widest) + 14, 64);
}
