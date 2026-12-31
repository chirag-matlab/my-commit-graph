import { el, ago } from './dom.js';
import { LOOKS, HEADING_HEIGHT, lineAt, renderRow, renderHeading, graphWidth, laneX, DOT_ROOM } from './rows.js';
import { place, keepInSight } from './place.js';
import { dayHeadings } from './days.js';
import { copiesByCommit, countIn } from './labels.js';
import { icon } from './icons.js';
import { toolbar } from './toolbar.js';
import { tour as makeTour } from './tour.js';
import { commitTray } from './tray.js';
import { rangeBetween } from './range.js';
import { buttonTip, menuTip } from './texts.js';
import { startTooltips } from './tooltip.js';
import { listenForKeys } from './keys.js';
import { openMenu, menuItems } from './menu.js';
import { renderDetails, renderPending } from './details.js';
import { renderDiff, renderNoDiff, colorCode } from './diff.js';
import { resizeHandle } from './resize.js';
import { appear, show } from './motion.js';
import { pickBar } from './pickBar.js';
import { reuser, setChildren } from './reuse.js';
import { changesOf, branchesOf, renamed } from './changes.js';
import { keepLanes } from './lines.js';
import { replayer } from './replay.js';

const PAGE = 1000;
const MAX_GRAPH_WIDTH = 260;
const OVERSCAN = 12;
const SEARCH_DELAY_MS = 250;
const FIRST_FILE_DELAY_MS = 60; // holding an arrow key passes many commits, and only the last one needs its changes
const CALM_MS = 200;
const FORGET_ACTION_MS = 3000; // the graph with the result of an action comes well within this time
const PENDING_DELAY_MS = 120; // quick answers never show a loading state
const MAX_CACHED_DETAILS = 300;
const vscode = acquireVsCodeApi();
const saved = { repo: null, filter: 'all', limit: PAGE, hideMerges: false, ...vscode.getState() };
const view = { look: 'compact', rows: [], headings: null, place: place(null, 0, LOOKS.compact, 0), copies: {}, copyNames: {}, copiesBySha: new Map(), refs: [], branches: [], recent: [], pick: null, indexBySha: new Map(), refsBySha: new Map(), stats: {}, head: {}, selected: null, base: null, matches: null };
let hasMore = false;
let request = 0;
let loading = false;
let isQuiet = false;    // nobody asked for the load that is on its way
let doing = null;      // the action the user started: { name, sha, shas, isDone }
let doingTimer;
let held = null;       // a graph that came halfway an action. The one after it shows the whole step
let branchesBefore = null; // where the branches were before the last action, to know its Undo
let afterDraw = null;
let stale = false;      // the repository changed during a load
let statsBusy = false;
let explainNoStart = false; // the button was just clicked, so say it when there is no start point
let detailsBusy = false;
let nextDetails = null; // the newest details request that is waiting its turn
let jumpTo = null;      // a commit to select once enough history is loaded
let searchTimer;
let pendingTimer;
let shownInPanel;     // the commit or comparison the bottom panel shows
let switchedAt = 0;   // when that last changed
let firstFileTimer;
let drawnRange;
let filesAs = 'list';
let openedFile = null;  // { key, path, from } of the file whose changes are shown
let diffRequest = 0;
let hasFork = false;    // the start of the shown branch is known
let repoTotal = 1;
const cachedDetails = new Map();
const busy = new Set();
const reuse = reuser();
let frame;
let midnight;
let arrangedOn;       // the day the headings were made for
let columnWidth = 0;   // the width of the graph column now
let isScrolling = false;
let hoverScrolls = false; // pointing at a commit also scrolls the graph sideways to its dot
let litLine = null;    // the number of the grey line under the pointer

const send = (type, data = {}) => vscode.postMessage({ type, ...data });
const act = (name, target = {}) => { say(''); clearTimeout(doingTimer); doing = { ...target, name, isDone: false }; setBusy('action', true); send('action', { name, ...target }); };
const copy = (text) => { send('copy', { text }); say('Copied.'); };
const save = (change) => { Object.assign(saved, change); vscode.setState(saved); };

// ---- page ----
const tools = toolbar({
  repo: (repo) => { save({ repo, filter: 'all', limit: PAGE }); reset(); load(); },
  filter: (filter) => setFilter(filter),
  mine: toggleMine,
  merges: toggleMerges,
  repos: () => send('chooseRepos'),
  keys: () => openHelp(),
  tour: () => tour.start(),
  look: toggleLook,
  hover: () => { hoverScrolls = !hoverScrolls; send('hoverScrolls', { isOn: hoverScrolls }); tools.update({ hoverScrolls }); },
  git: (name) => runGit(name),
  search: () => { clearTimeout(searchTimer); searchTimer = setTimeout(runSearch, SEARCH_DELAY_MS); },
  step: (step) => stepMatch(step),
});
const { searchBox } = tools;
const picking = pickBar({ act, open: (path) => { setBusy('openOnDisk', true); send('openOnDisk', { path }); } });
const topButton = el('button', { class: 'to-top icon moves', hidden: true, tip: buttonTip('top'), onclick: () => { if (view.rows.length) select(view.rows[0].sha); } }, icon('up'), el('span', {}, 'Top'));
const bar = el('div', { class: 'progress moves', role: 'progressbar', 'aria-label': 'Loading', hidden: true });
const notice = el('div', { class: 'notice moves', role: 'status', hidden: true });
const canvas = el('div', { class: 'canvas' }, el('p', { class: 'first-load', role: 'status' }, 'Loading commits…'));
const list = el('div', { class: 'list', role: 'listbox', tabindex: '0', 'aria-label': 'Commits' }, canvas);
const graphScrollSize = el('div');
const graphScroll = el('div', { class: 'graph-scroll', 'aria-hidden': 'true', tabindex: '-1', hidden: true }, graphScrollSize);
const details = el('aside', { class: 'moves', 'aria-label': 'Commit details', hidden: true });
const diffPane = el('div', { class: 'diff' }, ...renderNoDiff());
const detailsHandle = resizeHandle(details, { height: saved.detailsHeight, onChange: (detailsHeight) => save({ detailsHeight }) });

document.getElementById('app').append(
  tools.node,
  bar,
  el('main', {},
    el('section', {},
      list, graphScroll, picking.node, topButton, notice),
    details));

/** The bar runs while anything the user asked for is still working. */
function setBusy(what, isBusy) {
  if (isBusy) busy.add(what); else busy.delete(what);
  show(bar, busy.size > 0);
}

const TOOLBAR_ACTIONS = new Set(['fetch', 'pull', 'push']);

function showDone({ request: finishedRequest, name, message }) {
  setBusy(finishedRequest, false);
  if (TOOLBAR_ACTIONS.has(name)) tools.setGitBusy(name, false);
  if (finishedRequest === 'action') {
    picking.setBusy(false);
    if (doing) doing.isDone = true;
    clearTimeout(doingTimer);
    doingTimer = setTimeout(() => { doing = null; if (held) showGraph(held); }, FORGET_ACTION_MS);
  }
  if (message) say(message, 'done');
}

function runGit(name, target) {
  tools.setGitBusy(name, true);
  act(name, target);
}

const MAX_FILES_NAMED = 4;
function fileName(file) {
  const cut = file.lastIndexOf('/') + 1;
  return el('li', { tip: { title: file } }, el('span', { class: 'name' }, file.slice(cut)), el('span', { class: 'folder' }, file.slice(0, cut)));
}

/** What went wrong in plain words, with a button that solves it when there is one. */
function showProblem({ title, text, files = [], code, fix, raw }) {
  say(title, 'error');
  const more = files.length - MAX_FILES_NAMED;
  const solve = () => (TOOLBAR_ACTIONS.has(fix.name) ? runGit : act)(fix.name, fix);
  const copyRaw = ({ currentTarget: button }) => { send('copy', { text: raw }); button.textContent = 'Copied'; };
  notice.replaceChildren(
    el('div', { class: 'problem-title' }, icon('warning'), el('strong', {}, title),
      el('button', { class: 'icon', 'aria-label': 'Close this message', tip: buttonTip('close'), onclick: () => say('') }, icon('close'))),
    el('div', { class: 'problem' },
      text && el('p', {}, text),
      code && el('p', { class: 'code-text' }, code),
      files.length > 0 && el('ul', {}, ...files.slice(0, MAX_FILES_NAMED).map(fileName), more > 0 && el('li', { class: 'quiet' }, `and ${more} more`)),
      (fix || raw) && el('div', { class: 'problem-buttons' },
        fix && el('button', { class: 'main-button', onclick: solve }, fix.label),
        raw && el('button', { onclick: copyRaw }, 'Copy Git Message'))));
}

const NOTICE_MS = 4000;
let noticeTimer;
/** kind: 'done' after an action, 'error', or nothing for a hint. An error stays until it is closed. */
function say(text, kind = '') {
  clearTimeout(noticeTimer);
  show(notice, Boolean(text));
  if (!text) return; // the old words stay while it fades
  notice.replaceChildren(...(kind === 'done' ? [icon('check')] : []), el('span', {}, text));
  notice.className = `notice moves ${kind}`;
  notice.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  if (kind !== 'error') noticeTimer = setTimeout(() => say(''), NOTICE_MS);
}

// ---- loading ----
function setFilter(filter) {
  save({ filter, limit: PAGE });
  tools.update({ filter });
  list.scrollTop = 0;
  graphScroll.scrollLeft = 0;
  load();
  runSearch();
}

function toggleMine() {
  explainNoStart = saved.filter !== 'current';
  setFilter(explainNoStart ? 'current' : 'all');
}

function toggleMerges() {
  if (!hasFork) return;
  save({ hideMerges: !saved.hideMerges });
  tools.update({ hideMerges: saved.hideMerges });
  load();
  runSearch();
}

/** A quiet load is a refresh nobody asked for, so it shows no progress. */
function load({ quiet = false } = {}) {
  loading = true;
  isQuiet = quiet;
  if (!quiet) setBusy('load', true);
  stale = false;
  send('load', { repo: saved.repo, filter: saved.filter, limit: saved.limit, hideMerges: saved.hideMerges, fresh: !view.rows.length, request: ++request });
}

function loadMore() {
  if (loading || !hasMore) return;
  save({ limit: saved.limit * 2 });
  load();
}

function loaded() {
  loading = false;
  setBusy('load', false);
}

function reset() {
  clearTimeout(pendingTimer);
  cachedDetails.clear();
  Object.assign(view, { selected: null, base: null, matches: null, stats: {} });
  searchBox.value = '';
  tray.clear();
  tools.setMatches('', false);
  show(details, false);
  closeFile();
  list.scrollTop = 0;
  graphScroll.scrollLeft = 0;
}

/** Git takes several steps for one action, and the graph is read again after each of them. Only the last one is shown. */
function receiveGraph(data) {
  if (!doing || doing.isDone || !isQuiet) return showGraph(data);
  held = data;
  loaded();
  if (stale) load({ quiet: true });
}

/** What is on screen, for replay.js. */
function lookNow() {
  const { place: at, indexBySha, refs } = view;
  const topOf = (sha) => (indexBySha.has(sha) ? at.top(indexBySha.get(sha)) : undefined);
  const shas = new Map(refs.map((ref) => [ref.full, ref.sha]));
  return { ...replay.look(topOf, (full) => shas.get(full)), graph: view.rows, refs, stats: view.stats };
}

/** Show an action of the user as movement, and its Undo too. A change from somewhere else is just there. */
function prepareReplay(graph, repo, look) {
  replay.stop();
  const isUndo = branchesBefore !== null && branchesBefore === branchesOf(graph.refs);
  const isSameView = repo === saved.repo && graph.filter === saved.filter && look === view.look && view.rows.length > 0;
  if (!isQuiet || !isSameView || !(doing?.isDone || isUndo)) return;
  const action = doing?.isDone ? doing : { name: 'undo' };
  const before = lookNow();
  const changes = changesOf({ rows: before.graph, refs: before.refs }, graph, action);
  const hasMoved = branchesOf(before.refs) !== branchesOf(graph.refs);
  if (hasMoved) {
    branchesBefore = isUndo ? null : branchesOf(before.refs);
    doing = null;
  }
  afterDraw = () => replay.play(before, lookNow(), changes);
}

function showGraph({ graph, isNewUser, pick, recent, repo, repos, repoCount, filesAs: remembered, look, hoverScrolls: scrolls, select: wanted }) {
  held = null;
  if (repo === saved.repo && graph.filter === saved.filter && view.rows.length) {
    const oldSha = renamed(view.rows, graph.rows);
    graph.rows = keepLanes(view.rows, graph.rows, (sha) => oldSha.get(sha) ?? sha);
  }
  prepareReplay(graph, repo, look);
  jumpTo = wanted ?? jumpTo;
  filesAs = remembered;
  hoverScrolls = scrolls;
  picking.set(pick);
  const { filter } = graph;
  loaded();
  if (saved.repo && repo !== saved.repo) reset();
  hasMore = graph.hasMore;
  save({ repo, filter });
  view.rows = graph.rows;
  view.pick = pick;
  if (pick && view.rows[0]?.sha === 'WIP') view.rows[0].conflicts = pick.left.length; // a file that is fixed but not staged is no conflict any more
  view.head = graph.head;
  // A commit can be dropped on a local branch, and on a remote one that has no local branch yet.
  const local = new Set(graph.refs.filter((ref) => ref.kind === 'branch').map((ref) => ref.name));
  const takesCommits = (ref) => ref.kind === 'branch' || (ref.kind === 'remote' && !local.has(ref.name.slice(ref.name.indexOf('/') + 1)));
  view.branches = graph.refs.filter(takesCommits);
  view.refs = graph.refs;
  view.recent = recent;
  const current = graph.refs.find((ref) => ref.current);
  const behind = countIn(current?.track, 'behind');
  view.toPull = behind ? { full: current.upstream, count: behind } : null;
  view.hasRemote = graph.refs.some((ref) => ref.kind === 'remote');
  view.indexBySha = new Map(graph.rows.map((row, i) => [row.sha, i]));
  view.look = look;
  view.copies = graph.copies;
  view.copyNames = graph.copyNames;
  const copiesBefore = view.copiesBySha.get(view.selected)?.length;
  view.copiesBySha = copiesByCommit(graph.copies, graph.copyNames);
  view.refsBySha = Map.groupBy(graph.refs.map((ref) => ({ ...ref, isCopy: ref.sha in view.copies, takesCommits: takesCommits(ref) })), (ref) => shownSha(ref.sha));
  if (view.base && !view.indexBySha.has(view.base)) view.base = null;

  hasFork = Boolean(graph.fork);
  repoTotal = repoCount;
  tools.update({ repos, repo, repoCount, refs: graph.refs, head: graph.head, filter, hasFork, hideMerges: saved.hideMerges, look, hoverScrolls });
  if (explainNoStart && !graph.fork) say('No start point found for this branch, so its full history is shown.');
  explainNoStart = false;

  graphScroll.hidden = graphWidth(graph.rows) <= MAX_GRAPH_WIDTH;
  arrange();
  if (!view.rows.length) say('No commits yet.');
  const known = !details.hidden && !view.base && cachedDetails.get(view.selected);
  if (known && copiesBefore !== view.copiesBySha.get(view.selected)?.length) showDetails(known);
  if (jumpTo) continueJump();
  else refreshUncommitted();
  if (stale && !loading) load({ quiet: true });
  draw();
  greet(isNewUser);
}

/** Say hello to a new user once there is something to point at. Not while they came for one commit, or have a conflict to solve. */
let hasGreeted = false;
function greet(isNewUser) {
  if (!isNewUser || hasGreeted || !view.rows.length || view.pick || view.selected) return;
  hasGreeted = true;
  requestAnimationFrame(() => requestAnimationFrame(() => tour.start({ isNew: true }))); // after the draw
}

/** The column fits the rows around the screen. Every row draws its own part, so one scrollbar under the list moves them all. */
function sizeGraph(rows) {
  const width = graphWidth(rows);
  const fits = Math.min(width, MAX_GRAPH_WIDTH);
  // It only gets narrower when the scrolling stops, so the messages do not move left and right on the way.
  const next = isScrolling ? Math.max(columnWidth, fits) : fits;
  if (next !== columnWidth) {
    columnWidth = next;
    list.parentElement.style.setProperty('--graph-width', `${columnWidth}px`);
  }
  graphScrollSize.style.width = `${width}px`;
  graphScroll.style.visibility = width > MAX_GRAPH_WIDTH ? '' : 'hidden'; // it keeps its place, so the list never changes height while it scrolls
  moveGraph();
}

function moveGraph() {
  canvas.style.setProperty('--graph-x', `${-graphScroll.scrollLeft}px`);
}

function showDot(row) {
  const left = keepInSight(laneX(row.lane), graphScroll.scrollLeft, columnWidth, DOT_ROOM);
  graphScroll.scrollTo({ left, behavior: document.body.classList.contains('vscode-reduce-motion') ? 'instant' : 'smooth' });
}

/** Uncommitted files can change while the list of commits stays the same. */
function refreshUncommitted() {
  if (view.selected !== 'WIP') return;
  if (view.indexBySha.has('WIP')) askDetails('details', { sha: 'WIP' });
  else closeDetails();
}

/** Work out where the rows are. The day headings change at midnight, also when no commit does. */
function arrange() {
  const now = new Date();
  arrangedOn = now.toDateString();
  view.headings = view.look === 'timeline' ? dayHeadings(view.rows, now) : null;
  view.place = place(view.headings, view.rows.length, LOOKS[view.look], HEADING_HEIGHT);
  canvas.style.height = `${view.place.height}px`;
  clearTimeout(midnight);
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  midnight = setTimeout(() => { arrange(); draw(); }, tomorrow - now + 1000);
}

/** The chosen commit stays in sight. Without one, the first commit on screen stays the first. */
function toggleLook() {
  const first = view.rows.length ? view.place.indexAt(list.scrollTop) : 0;
  const chosen = view.indexBySha.get(view.selected);
  const chosenTop = chosen === undefined ? 0 : view.place.top(chosen) - list.scrollTop;
  const isChosenInSight = chosen !== undefined && chosenTop >= 0 && chosenTop < list.clientHeight;
  view.look = view.look === 'compact' ? 'timeline' : 'compact';
  send('look', { mode: view.look });
  tools.update({ look: view.look });
  arrange();
  if (view.rows.length) list.scrollTop = isChosenInSight ? view.place.top(chosen) - chosenTop : first && view.place.top(first);
  if (isChosenInSight) scrollToRow(chosen);
  draw();
  appear(list);
}

// ---- drawing: only the rows on screen exist in the page ----
function draw({ onlyIfMoved = false } = {}) {
  if (onlyIfMoved && frame) return; // a draw is already on its way
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(() => {
    frame = null;
    if (arrangedOn !== new Date().toDateString()) arrange(); // a timer does not run while the computer sleeps
    const first = Math.max(0, view.place.indexAt(list.scrollTop) - OVERSCAN);
    const last = Math.min(view.rows.length, view.place.indexAt(list.scrollTop + list.clientHeight) + 1 + OVERSCAN);
    show(topButton, list.scrollTop >= list.clientHeight);
    const range = `${first}-${last}`;
    if (onlyIfMoved && range === drawnRange) return;
    drawnRange = range;
    const shown = view.rows.slice(first, last);
    sizeGraph(shown);
    setChildren(canvas, reuse(shown.flatMap((row, i) => {
      const index = first + i;
      const heading = view.headings?.[index];
      return [...(heading ? [{ id: `day-${index}`, from: [heading, view.place], make: () => renderHeading(heading, index, view) }] : []),
        { id: index, from: whatRowShows(row), make: () => renderRow(row, index, view, tray.has(row.sha)) }];
    })));
    lightLine();
    const active = view.indexBySha.get(view.selected);
    if (active >= first && active < last) list.setAttribute('aria-activedescendant', `row-${active}`);
    else list.removeAttribute('aria-activedescendant');

    const missing = shown.filter((row) => !(row.sha in view.stats)).map((row) => row.sha);
    if (missing.length && !statsBusy) {
      statsBusy = true;
      for (const sha of missing) view.stats[sha] = null; // asked for, not here yet
      send('stats', { shas: missing });
    }
    if (last >= view.rows.length) loadMore();
    tour.place();
    const next = afterDraw;
    afterDraw = null;
    next?.();
  });
}

/** For a change nobody waits for. New rows would cut the movement of an action off. */
function drawCalmly(work) {
  if (afterDraw) requestAnimationFrame(() => replay.afterwards(work)); // it starts with the next draw
  else replay.afterwards(work);
}

/** Everything renderRow reads that can change while the row stays. The place changes with every load and look. */
const whatRowShows = (row) => [
  row, view.place, row.sha === view.selected, row.sha === view.base, Boolean(view.matches && !view.matches.has(row.sha)),
  view.look === 'timeline' ? view.stats[row.sha] : null, row.time ? ago(row.time) : '', tray.has(row.sha),
];

/** The line of the chosen commit and the grey line under the pointer get a color, to follow them among the others. */
function lightLine() {
  for (const part of canvas.querySelectorAll('.lit')) part.classList.remove('lit');
  const chosen = view.rows[view.indexBySha.get(view.selected)];
  for (const number of new Set([litLine, chosen && !chosen.own ? chosen.color : null])) {
    if (number !== null) for (const part of canvas.querySelectorAll(`[data-line="${number}"]`)) part.classList.add('lit');
  }
}

/** One request at a time. Holding an arrow key then skips the commits in between. */
function askDetails(type, data) {
  if (detailsBusy) {
    nextDetails = [type, data];
    return;
  }
  detailsBusy = true;
  send(type, data);
}

function detailsAnswered() {
  detailsBusy = false;
  if (!nextDetails) return;
  const waiting = nextDetails;
  nextDetails = null;
  askDetails(...waiting);
}

/** The row that stands for a commit: its own, or the one it is a copy of. */
const shownSha = (sha) => view.copies[sha] ?? sha;

function select(wanted) {
  const sha = shownSha(wanted);
  const index = view.indexBySha.get(sha);
  if (index === undefined) {
    jumpTo = sha;
    return continueJump();
  }
  Object.assign(view, { selected: sha, base: null });
  scrollToRow(index);
  showOrAsk(view.rows[index]);
  showMatchCount();
  draw();
  requestAnimationFrame(() => showDot(view.rows[index])); // after the draw, which sets the width of the graph
}

function scrollToRow(index) {
  const top = view.place.top(index);
  const height = LOOKS[view.look];
  const withHeading = top - (view.headings?.[index] ? HEADING_HEIGHT : 0);
  if (withHeading < list.scrollTop) list.scrollTop = withHeading;
  else if (top + height > list.scrollTop + list.clientHeight) list.scrollTop = top + height - list.clientHeight;
}

function fillDetails(children) {
  details.replaceChildren(detailsHandle, ...children);
  const shown = `${view.base} ${view.selected}`;
  const isOther = shown !== shownInPanel;
  shownInPanel = shown;
  // Holding an arrow key passes commits faster than they can move, and would only flicker.
  if (isOther && !details.hidden && performance.now() - switchedAt > CALM_MS) appear(...children);
  if (isOther) switchedAt = performance.now();
  if (!details.hidden) return;
  show(details, true);
  // The panel covers the lower rows when it opens, so keep the chosen commit in sight.
  const index = view.indexBySha.get(view.selected);
  if (index !== undefined) scrollToRow(index);
}

/** What the title of the panel needs to know about a commit. */
const knownAbout = (sha) => ({
  close: closeDetails, copy, copies: view.copiesBySha.get(sha) ?? [],
  name: view.copyNames[sha] ?? '',
});

/** Show a commit read before at once. Otherwise ask Git, and say so when it takes a moment. */
function showOrAsk(row) {
  clearTimeout(pendingTimer);
  const known = cachedDetails.get(row.sha);
  if (known) {
    nextDetails = null;
    return showDetails(known);
  }
  askDetails('details', { sha: row.sha });
  pendingTimer = setTimeout(() => {
    closeFile();
    fillDetails(renderPending(row, { ...knownAbout(row.sha), diffPane }));
  }, PENDING_DELAY_MS);
}

/** Load twice as much history each time until the wanted commit is there. */
function continueJump() {
  const sha = shownSha(jumpTo);
  if (view.indexBySha.has(sha)) {
    jumpTo = null;
    select(sha);
  } else if (hasMore) loadMore();
  else {
    jumpTo = null;
    showProblem({ title: 'That commit is not in the branches shown' });
  }
}

function closeDetails() {
  clearTimeout(pendingTimer);
  clearTimeout(firstFileTimer);
  nextDetails = null;
  Object.assign(view, { selected: null, base: null });
  show(details, false);
  list.focus();
  draw();
}

/** Why a file of the uncommitted changes needs work: 'marked' or 'choose' (see src/unfinished.js), or null. */
const conflictOf = (file) => (view.pick ? view.pick.left.find(({ path }) => path === file.path)?.state : file.isConflict && 'marked') || null;

/** The button that solves the conflict of a file. */
function solveConflict({ conflict, path }) {
  if (!conflict) return null;
  if (conflict === 'choose') return { label: 'Choose What to Keep…', tip: buttonTip('chooseVersion'), run: () => act('chooseVersion', { sha: view.pick.sha, path }) };
  return { label: 'Fix in Editor', tip: buttonTip('fixConflict'), run: () => { setBusy('openOnDisk', true); send('openOnDisk', { path }); } };
}

function showDetails(answer) {
  // The files that need work come first.
  const data = answer.sha !== 'WIP' ? answer
    : { ...answer, files: answer.files.map((file) => ({ ...file, conflict: conflictOf(file) })).sort((a, b) => Boolean(b.conflict) - Boolean(a.conflict)) };
  if (data.sha !== 'WIP' && !data.compared) {
    cachedDetails.set(data.sha, data); // a commit never changes
    if (cachedDetails.size > MAX_CACHED_DETAILS) cachedDetails.delete(cachedDetails.keys().next().value);
  }
  // An older answer can arrive late.
  if (data.sha !== view.selected || Boolean(data.compared) !== Boolean(view.base)) return;
  clearTimeout(pendingTimer);
  const key = keyOf(data);
  const opened = openedFile?.key === key && data.files.find((file) => file.path === openedFile.path);
  const scrolled = opened ? details.querySelector('.files')?.scrollTop ?? 0 : 0;
  if (!opened) closeFile();
  fillDetails(renderDetails(data, {
    ...knownAbout(data.sha), select, filesAs, diffPane,
    setFilesAs: (mode) => {
      filesAs = mode;
      send('filesAs', { mode });
      showDetails(data);
      details.querySelector('.view-as').focus();
    },
    openFile: showFile,
    fileMenu: (from, file, event) => openMenu({ x: event.clientX, y: event.clientY }, [
      ...[solveConflict(file)].filter(Boolean),
      { label: 'Open Changes in Editor Tab', tip: menuTip('openChanges', 'Open Changes in Editor Tab'), run: () => openInTab(from, file) },
      { label: 'Open File in Editor Tab', tip: menuTip('openFile', 'Open File in Editor Tab'), run: () => { setBusy('openOnDisk', true); send('openOnDisk', { path: file.path }); } },
    ], event.currentTarget),
  }));
  if (!opened) return openFirstFile(data);
  details.querySelector('.files').scrollTop = scrolled;
  markOpenedFile();
  if (data.sha === 'WIP') showFile(data, opened); // it may have been edited since
}

/** The first one in the list the user sees, which depends on the list or folder view. */
function openFirstFile(data) {
  const path = details.querySelector('.file')?.dataset.path;
  if (!path) return diffPane.replaceChildren(...renderNoDiff('No files changed.'));
  firstFileTimer = setTimeout(() => showFile(data, data.files.find((file) => file.path === path)), FIRST_FILE_DELAY_MS);
}

// ---- the changes of one file ----
const keyOf = ({ base, sha }) => (sha === 'WIP' ? sha : `${base}..${sha}`);

function openInTab({ base, sha }, file) {
  setBusy('openFile', true);
  send('openFile', { base, sha, file });
}

function showFile(from, file) {
  clearTimeout(firstFileTimer);
  openedFile = { key: keyOf(from), path: file.path, from };
  markOpenedFile();
  setBusy('diff', true);
  send('diff', { base: from.base, sha: from.sha, file, request: ++diffRequest });
}

function closeFile(...message) {
  clearTimeout(firstFileTimer);
  openedFile = null;
  diffRequest++; // an answer still on its way is no longer wanted
  diffPane.replaceChildren(...message);
  markOpenedFile();
}

function markOpenedFile() {
  for (const button of details.querySelectorAll('.file')) button.setAttribute('aria-current', String(button.dataset.path === openedFile?.path));
}

function showDiff({ request: answered, file, diff }) {
  if (answered !== diffRequest) return;
  const { from } = openedFile;
  const isSameFile = diffPane.dataset.file === `${openedFile.key} ${file.path}`;
  const before = isSameFile && diffPane.querySelector('.diff-text');
  const [top, left] = before ? [before.scrollTop, before.scrollLeft] : [0, 0];
  diffPane.replaceChildren(...renderDiff(file, diff, () => openInTab(from, file), solveConflict(file)));
  diffPane.dataset.file = `${openedFile.key} ${file.path}`;
  diffPane.querySelector('.diff-text')?.scrollTo(left, top);
  if (!isSameFile) appear(...diffPane.children);
}

// ---- search ----
function runSearch() {
  const query = searchBox.value.trim();
  setBusy('search', Boolean(query));
  if (query) return send('search', { query, filter: saved.filter, hideMerges: saved.hideMerges });
  view.matches = null;
  showMatchCount();
  draw();
}

function showResults({ query, shas }) {
  if (query !== searchBox.value.trim()) return;
  setBusy('search', false);
  view.matches = new Set(shas.map(shownSha));
  showMatchCount();
  draw();
}

function showMatchCount() {
  const order = [...(view.matches ?? [])]; // newest first
  const at = order.indexOf(view.selected);
  tools.setMatches(view.matches ? (order.length ? `${at >= 0 ? `${at + 1} of ` : ''}${order.length} found` : 'No matches') : '', order.length > 0);
}

function stepMatch(step) {
  const order = [...(view.matches ?? [])];
  if (!order.length) return;
  const at = order.indexOf(view.selected);
  select(order[at < 0 ? 0 : (at + step + order.length) % order.length]);
}

// ---- input ----
const rowAt = (event) => view.rows[event.target.closest('.row')?.dataset.index];

function showMenu(row, x, y) {
  openMenu({ x, y }, menuItems(row, view.refsBySha.get(row.sha) ?? [], act, copy, { ...deletingFrom(row), canPull: row.own === 'waits' && commitsAfter(view.head.sha).has(row.sha), pick: view.pick, addToTray: () => tray.add(row) }), list);
}

/**
 * From which branch a commit can be deleted. canDelete: from the one you are on. newestOf: from other local branches, where it is the
 * newest one. olderOf: the name of another branch that has to be checked out first. Git checks it again, with the commits that are not loaded.
 */
function deletingFrom(row) {
  if (row.isMerge || row.stash || row.parents.length !== 1) return {};
  if (view.head.branch && commitsAfter(row.sha).has(shownSha(view.head.sha))) return { canDelete: true };
  const isLocal = (ref) => ref.kind === 'branch' && !ref.current;
  const newestOf = view.refs.filter((ref) => isLocal(ref) && ref.sha === row.sha);
  const older = !newestOf.length && view.refs.find((ref) => isLocal(ref) && ref.name === row.branch?.name);
  return { newestOf, olderOf: older ? older.name : null };
}

/** The commit and every loaded commit built on it. Rows list children before parents. */
function commitsAfter(sha) {
  const found = new Set([sha]);
  for (let i = view.indexBySha.get(sha) - 1; i >= 0; i--) {
    if (view.rows[i].parents.some((parent) => found.has(parent))) found.add(view.rows[i].sha);
  }
  return found;
}

const tray = commitTray(list, {
  rowAt,
  // The current branch first, then the ones you picked onto lately, then the newest work, then the ones that already have the commit.
  branches: (rows) => {
    const newer = rows.map((row) => commitsAfter(row.sha));
    const recent = new Map(view.recent.map((full, i) => [full, i - view.recent.length]));
    const place = (ref) => (ref.current ? -Infinity : recent.get(ref.full) ?? view.indexBySha.get(shownSha(ref.sha)) ?? Infinity);
    return view.branches.map((ref) => ({ ...ref, hasIt: newer.every((found) => found.has(shownSha(ref.sha))), isRecent: recent.has(ref.full) }))
      .sort((a, b) => a.hasIt - b.hasIt || (place(a) === place(b) ? 0 : place(a) - place(b)));
  },
  pick: (shas, ref) => act('pickOnto', { shas, ref, isConfirmed: true }),
  newestFirst: (rows) => [...rows].sort((a, b) => view.indexBySha.get(a.sha) - view.indexBySha.get(b.sha)),
  isIn: (row, ref) => commitsAfter(row.sha).has(shownSha(ref.sha)),
  tipOf: (ref) => view.rows[view.indexBySha.get(shownSha(ref.sha))]?.subject,
  compare: compareTwo,
  hasRemote: () => view.hasRemote,
  changed: () => draw(),
});
const replay = replayer(list.parentElement, list, (node) => view.rows[node.dataset.index]);
const tour = makeTour(list, { ended: () => send('tourSeen'), openSidebar: () => send('openSidebar') });
list.addEventListener('scroll', () => { replay.stop(); isScrolling = true; draw({ onlyIfMoved: true }); });
for (const type of ['pointerdown', 'keydown']) list.addEventListener(type, () => replay.stop(), true); // nobody has to wait for an animation
list.addEventListener('scrollend', () => { isScrolling = false; draw(); });
graphScroll.addEventListener('scroll', moveGraph);
list.addEventListener('wheel', ({ deltaX, deltaY }) => {
  if (Math.abs(deltaX) > Math.abs(deltaY)) graphScroll.scrollBy({ left: deltaX, behavior: 'instant' });
}, { passive: true });
let pointedRow = null;
function pointAtLine(event) {
  const row = event && rowAt(event);
  if (hoverScrolls && row && row !== pointedRow) showDot(row);
  pointedRow = row;
  const box = row && event.target.closest('.row').getBoundingClientRect();
  const x = row && event.clientX - box.left;
  const next = row ? lineAt(row, x < columnWidth ? x + graphScroll.scrollLeft : Infinity, event.clientY - box.top, view.look) : null;
  if (next === litLine) return;
  litLine = next;
  lightLine();
}
list.addEventListener('pointermove', pointAtLine);
list.addEventListener('pointerleave', () => pointAtLine(null));
new ResizeObserver(() => draw()).observe(list);
addEventListener('focus', () => draw());
document.addEventListener('visibilitychange', () => { if (!document.hidden) draw(); });
list.addEventListener('click', (event) => {
  const row = rowAt(event);
  if (!row) return;
  if (event.shiftKey) return addRange(row);
  if (event.metaKey || event.ctrlKey) return addOne(row);
  if (event.target.closest('[data-pull]')) return event.detail > 1 ? undefined : runGit('pull');
  // The second click of a double click must not close what the first one opened.
  if (row.sha === view.selected && !view.base && !details.hidden) return event.detail > 1 ? undefined : closeDetails();
  select(row.sha);
});
list.addEventListener('contextmenu', (event) => {
  event.preventDefault();
  const row = rowAt(event);
  if (row) showMenu(row, event.clientX, event.clientY);
});
list.addEventListener('keydown', (event) => {
  const at = view.indexBySha.get(view.selected) ?? -1;
  const page = list.clientHeight - 2 * LOOKS[view.look]; // one row of the page before stays in sight
  const from = view.place.top(Math.max(at, 0));
  const target = { ArrowDown: at + 1, ArrowUp: at - 1, PageDown: Math.max(at + 1, view.place.indexAt(from + page)), PageUp: Math.min(at - 1, view.place.indexAt(from - page)), Home: 0, End: view.rows.length - 1 }[event.key];
  if (target !== undefined && view.rows.length) select(view.rows[Math.min(Math.max(target, 0), view.rows.length - 1)].sha);
  else if (at >= 0 && (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) {
    const box = list.getBoundingClientRect();
    showMenu(view.rows[at], box.left + 120, box.top + view.place.top(at) + LOOKS[view.look] - list.scrollTop);
  } else return;
  event.preventDefault();
});
addEventListener('keydown', (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key === 'f') { event.preventDefault(); searchBox.select(); }
  else if (event.key === 'Escape' && !details.hidden && !event.target.closest('dialog')) closeDetails();
});

/** Compare from the older commit (lower in the list) to the newer one. */
function compareTwo(...rows) {
  const [newer, older] = rows.map((row) => row.sha).sort((a, b) => view.indexBySha.get(a) - view.indexBySha.get(b));
  Object.assign(view, { selected: newer, base: older });
  clearTimeout(pendingTimer);
  askDetails('compare', { base: older, sha: newer });
  draw();
}

/** Put a commit in the tray, or take it out. As in any list, the first time takes the chosen commit along. */
function addOne(row) {
  if (row.sha === 'WIP' || row.stash) return;
  const chosen = view.rows[view.indexBySha.get(view.selected)];
  const isAlong = !tray.last() && chosen && !view.base && chosen.sha !== row.sha && chosen.sha !== 'WIP' && !chosen.stash;
  if (isAlong) tray.add(chosen, row); else tray.toggle(row);
}

/** From the commit added last, or else the chosen one, up to this one. */
function addRange(row) {
  const from = view.indexBySha.get((tray.last() ?? {}).sha) ?? view.indexBySha.get(view.selected);
  const to = view.indexBySha.get(row.sha);
  const rows = rangeBetween(view.rows, from ?? to, to);
  if (rows.length) tray.add(...rows);
}
list.addEventListener('mousedown', (event) => { if (event.shiftKey) event.preventDefault(); }); // or the browser selects the text in between

function pickChosen() {
  const row = view.rows[view.indexBySha.get(view.selected)];
  if (row && row.sha !== 'WIP' && !row.stash) tray.add(row);
}

const { openHelp } = listenForKeys([
  { key: 'm', label: 'My branch commits on or off', run: toggleMine },
  { key: 'h', label: 'Hide merges on or off (one branch only)', run: toggleMerges },
  { key: 'v', label: 'Compact or Timeline view', run: toggleLook },
  { key: 't', label: 'Go to the newest commit', run: () => topButton.click() },
  { key: '/', label: 'Search', run: () => searchBox.select() },
  { key: 'n', label: 'Next match', run: () => stepMatch(1) },
  { key: 'N', label: 'Previous match', run: () => stepMatch(-1) },
  { key: 'b', label: 'Choose a branch', run: () => tools.openFilter() },
  { key: 'r', label: 'Choose repositories', run: () => { if (repoTotal > 1) send('chooseRepos'); } },
  { key: 'f', label: 'Fetch', run: () => tools.node.querySelector('.fetch').click() },
  { key: 'l', label: 'Files as list or tree', run: () => details.querySelector('.view-as')?.click() },
  { key: 'p', label: 'Put the chosen commit in the tray, to cherry-pick it', run: pickChosen },
  { key: 'c', label: 'Copy the commit ID', run: () => { if (view.selected && view.selected !== 'WIP') copy(view.selected); } },
]);

function showError({ request: failed, ...problem }) {
  showProblem(problem);
  if (failed === 'stats') statsBusy = false;
  else if (failed === 'search') setBusy('search', false);
  else if (failed === 'diff') closeFile(...renderNoDiff());
  else if (failed === 'details' || failed === 'compare') {
    if (!nextDetails) closeDetails(); // do not leave "Loading files…" on screen
    detailsAnswered();
  } else if (failed === 'load') {
    loaded();
    canvas.querySelector('.first-load')?.remove();
    if (stale) load({ quiet: true });
  }
}

addEventListener('message', ({ data }) => {
  switch (data.type) {
    case 'graph': if (data.request === request) receiveGraph(data); break;
    case 'same':
      if (data.request !== request) break;
      if (held && (doing?.isDone || !isQuiet)) { showGraph(held); break; } // the same as the one that waits here
      loaded();
      if (jumpTo) continueJump();
      else refreshUncommitted();
      if (stale && !loading) load({ quiet: true });
      drawCalmly(() => { arrange(); draw(); }); // keeps "5 minutes ago" correct
      break;
    case 'done': showDone(data); break;
    case 'show':
      if (data.repo !== saved.repo) reset();
      save({ repo: data.repo });
      closeDetails();
      jumpTo = data.sha ?? null;
      setFilter(data.filter);
      break;
    case 'details': showDetails(data.details); detailsAnswered(); break;
    case 'diff': showDiff(data); break;
    case 'colors': colorCode(data.colors); break;
    case 'stats': statsBusy = false; Object.assign(view.stats, data.stats); drawCalmly(draw); break;
    case 'results': showResults(data); break;
    case 'changed': if (loading) stale = true; else load({ quiet: true }); break;
    case 'error': showError(data); break;
  }
});
startTooltips();
load();
