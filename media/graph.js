import { el } from './dom.js';
import { ROW_HEIGHT, renderRow, graphWidth } from './rows.js';
import { icon } from './icons.js';
import { listenForKeys } from './keys.js';
import { letCommitsBeDragged } from './drag.js';
import { openMenu, menuItems } from './menu.js';
import { renderDetails, renderPending } from './details.js';
import { renderDiff, renderNoDiff } from './diff.js';
import { resizeHandle } from './resize.js';
import { show } from './motion.js';

const PAGE = 1000;
const OVERSCAN = 12;
const SEARCH_DELAY_MS = 250;
const PENDING_DELAY_MS = 120; // quick answers never show a loading state
const MAX_CACHED_DETAILS = 300;
const vscode = acquireVsCodeApi();
const saved = { repo: null, filter: 'all', limit: PAGE, hideMerges: false, ...vscode.getState() };
const view = { rows: [], copies: {}, branches: [], indexBySha: new Map(), refsBySha: new Map(), stats: {}, head: {}, selected: null, base: null, matches: null };
let hasMore = false;
let request = 0;
let loading = false;
let stale = false;      // the repository changed during a load
let statsBusy = false;
let explainNoStart = false; // the button was just clicked, so say it when there is no start point
let detailsBusy = false;
let nextDetails = null; // the newest details request that is waiting its turn
let jumpTo = null;      // a commit to select once enough history is loaded
let searchTimer;
let pendingTimer;
let drawnRange;
let filesAs = 'list';
let openedFile = null;  // { key, path, from } of the file whose changes are shown
let diffRequest = 0;
let track = ''; // how the current branch differs from its remote, as in "ahead 1, behind 9"
const cachedDetails = new Map();
const busy = new Set();
let frame;

const send = (type, data = {}) => vscode.postMessage({ type, ...data });
const act = (name, target = {}) => { setBusy('action', true); send('action', { name, ...target }); };
const copy = (text) => { send('copy', { text }); say('Copied.'); };
const save = (change) => { Object.assign(saved, change); vscode.setState(saved); };

// ---- page ----
const repoPicker = el('select', { 'aria-label': 'Repository', hidden: true, onchange: () => { save({ repo: repoPicker.value, filter: 'all', limit: PAGE }); reset(); load(); } });
const reposButton = el('button', { hidden: true, class: 'icon', title: 'Choose which repositories to show (r)', 'aria-label': 'Choose repositories', onclick: () => send('chooseRepos') }, icon('repos'));
const filterPicker = el('select', { 'aria-label': 'Branches to show', onchange: () => setFilter(filterPicker.value) });
const mineButton = el('button', {
  class: 'icon', 'aria-pressed': 'false', 'aria-label': 'My branch commits', title: 'My branch commits: only those made since this branch was created (m)',
  onclick: () => { explainNoStart = saved.filter !== 'current'; setFilter(explainNoStart ? 'current' : 'all'); },
}, icon('branch'));
const mergesButton = el('button', {
  class: 'icon', 'aria-pressed': 'false', hidden: true, 'aria-label': 'Hide merges', title: 'Hide merge commits (h)',
  onclick: () => {
    save({ hideMerges: !saved.hideMerges });
    mergesButton.setAttribute('aria-pressed', String(saved.hideMerges));
    load();
    runSearch();
  },
}, icon('hideMerges'));
const topButton = el('button', { class: 'to-top icon moves', hidden: true, title: 'Go to the newest commit (t)', onclick: () => { if (view.rows.length) select(view.rows[0].sha); } }, icon('up'), 'Top');
const searchBox = el('input', { type: 'search', placeholder: 'Search commits', title: 'Press / to search. Text or commit ID. Also author:ann, file:app.js, change:code', 'aria-label': 'Search commits', oninput: () => { clearTimeout(searchTimer); searchTimer = setTimeout(runSearch, SEARCH_DELAY_MS); } });
const matchCount = el('span', { class: 'quiet', role: 'status' });
const previous = el('button', { class: 'icon', 'aria-label': 'Previous match', title: 'Previous match (N)', hidden: true, onclick: () => stepMatch(-1) }, icon('up'));
const next = el('button', { class: 'icon', 'aria-label': 'Next match', title: 'Next match (n)', hidden: true, onclick: () => stepMatch(1) }, icon('down'));
const GIT_BUTTONS = { fetch: ['Fetch (f)', 'Fetching…', 'Fetch finished.'], pull: ['Pull', 'Pulling…', 'Pull finished.'], push: ['Push', 'Pushing…', 'Push finished.'] };
const gitButtons = Object.fromEntries(Object.keys(GIT_BUTTONS).map((name) =>
  [name, el('button', { class: 'icon', onclick: () => { setGitBusy(name, true); act(name); } }, icon(name), el('span', { class: 'count' }))]));
const bar = el('div', { class: 'progress moves', role: 'progressbar', 'aria-label': 'Loading', hidden: true });
const notice = el('div', { class: 'notice moves', role: 'status', hidden: true });
const canvas = el('div', { class: 'canvas' }, el('p', { class: 'first-load', role: 'status' }, 'Loading commits…'));
const list = el('div', { class: 'list', role: 'listbox', tabindex: '0', 'aria-label': 'Commits' }, canvas);
const details = el('aside', { class: 'moves', 'aria-label': 'Commit details', hidden: true });
const diffPane = el('div', { class: 'diff' }, ...renderNoDiff());
const detailsHandle = resizeHandle(details, { height: saved.detailsHeight, onChange: (detailsHeight) => save({ detailsHeight }) });
const heading = (name, label) => el('div', { class: `cell ${name}` }, label);

document.getElementById('app').append(
  el('div', { class: 'toolbar' },
    el('div', { class: 'group' }, repoPicker, reposButton, filterPicker),
    el('div', { class: 'group' }, mineButton, mergesButton),
    el('div', { class: 'search' }, searchBox, matchCount, previous, next),
    el('div', { class: 'group' }, ...Object.values(gitButtons))),
  bar,
  notice,
  el('main', {},
    el('section', {},
      el('div', { class: 'row head', 'aria-hidden': 'true' }, heading('graph', 'Graph'), heading('message', 'Message'),
        heading('author', 'Author'), heading('date', 'Date'), heading('stat', 'Changes'), heading('sha', 'Commit')),
      list, topButton),
    details));

/** The bar runs while anything the user asked for is still working. */
function setBusy(what, isBusy) {
  if (isBusy) busy.add(what); else busy.delete(what);
  show(bar, busy.size > 0);
}

/** Only one of fetch, pull and push can run at a time. */
function setGitBusy(name, isBusy) {
  for (const button of Object.values(gitButtons)) button.disabled = isBusy;
  gitButtons[name].classList.toggle('working', isBusy);
  labelGitButton(name);
}

/** The number is how many commits wait to be pulled or pushed. */
function labelGitButton(name) {
  const button = gitButtons[name];
  const [label, working] = GIT_BUTTONS[name];
  const word = { pull: 'behind', push: 'ahead' }[name];
  const count = (word && track.match(new RegExp(`${word} (\\d+)`))?.[1]) ?? '';
  const text = button.classList.contains('working') ? working : count ? `${label}: ${count} waiting` : label;
  button.title = text;
  button.setAttribute('aria-label', text);
  button.lastChild.textContent = count;
  button.classList.toggle(`waits-${name}`, Boolean(count));
}

function showDone({ request: finishedRequest, name, finished }) {
  setBusy(finishedRequest, false);
  if (!Object.hasOwn(GIT_BUTTONS, name ?? '')) return;
  setGitBusy(name, false);
  if (finished) say(GIT_BUTTONS[name][2]);
}

let noticeTimer;
function say(text, isError = false) {
  clearTimeout(noticeTimer);
  show(notice, Boolean(text));
  if (!text) return; // the old words stay while it fades
  notice.textContent = text;
  notice.classList.toggle('error', isError);
  notice.setAttribute('role', isError ? 'alert' : 'status');
  if (!isError) noticeTimer = setTimeout(() => say(''), 3000);
}

// ---- loading ----
function setFilter(filter) {
  save({ filter, limit: PAGE });
  filterPicker.value = filter;
  mineButton.setAttribute('aria-pressed', String(filter === 'current'));
  list.scrollTop = 0;
  load();
  runSearch();
}

/** A quiet load is a refresh nobody asked for, so it shows no progress. */
function load({ quiet = false } = {}) {
  loading = true;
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
  matchCount.textContent = '';
  show(details, false);
  closeFile();
  list.scrollTop = 0;
}

function showGraph({ graph, repo, repos, repoCount, filesAs: remembered, select: wanted }) {
  jumpTo = wanted ?? jumpTo;
  filesAs = remembered;
  const { filter } = graph;
  loaded();
  if (saved.repo && repo !== saved.repo) reset();
  hasMore = graph.hasMore;
  save({ repo, filter });
  view.rows = graph.rows;
  view.head = graph.head;
  view.branches = graph.refs.filter((ref) => ref.kind === 'branch');
  view.indexBySha = new Map(graph.rows.map((row, i) => [row.sha, i]));
  view.copies = graph.copies;
  // A branch that only holds copies has its label on the commits that stand for them.
  view.refsBySha = Map.groupBy(graph.refs.map((ref) => ({ ...ref, isCopy: ref.sha in view.copies })), (ref) => shownSha(ref.sha));
  if (view.base && !view.indexBySha.has(view.base)) view.base = null;

  repoPicker.replaceChildren(...repos.map(({ root, name }) => el('option', { value: root, title: root }, name)));
  repoPicker.value = repo;
  repoPicker.hidden = repos.length < 2;
  reposButton.hidden = repoCount < 2;
  const group = (label, kind) => {
    const refs = graph.refs.filter((ref) => ref.kind === kind);
    return refs.length ? el('optgroup', { label }, ...refs.map((ref) => el('option', { value: ref.full }, ref.name))) : null;
  };
  filterPicker.replaceChildren(...[el('option', { value: 'all' }, 'All branches'), el('option', { value: 'current' }, `Current: ${graph.head.branch ?? 'no branch'}`),
    group('Branches', 'branch'), group('Remotes', 'remote'), group('Tags', 'tag')].filter(Boolean));
  filterPicker.value = filter;
  mineButton.setAttribute('aria-pressed', String(filter === 'current'));
  mergesButton.hidden = !graph.fork;
  mergesButton.setAttribute('aria-pressed', String(saved.hideMerges));
  if (explainNoStart && !graph.fork) say('No start point found for this branch, so its full history is shown.');
  explainNoStart = false;
  track = graph.refs.find((ref) => ref.current)?.track ?? '';
  Object.keys(gitButtons).forEach(labelGitButton);

  document.documentElement.style.setProperty('--graph-width', `${graphWidth(graph.rows)}px`);
  canvas.style.height = `${view.rows.length * ROW_HEIGHT}px`;
  if (!view.rows.length) say('No commits yet.');
  if (jumpTo) continueJump();
  else refreshUncommitted();
  if (stale && !loading) load({ quiet: true });
  draw();
}

/** Uncommitted files can change while the list of commits stays the same. */
function refreshUncommitted() {
  if (view.selected !== 'WIP') return;
  if (view.indexBySha.has('WIP')) askDetails('details', { sha: 'WIP' });
  else closeDetails();
}

// ---- drawing: only the rows on screen exist in the page ----
function draw({ onlyIfMoved = false } = {}) {
  if (onlyIfMoved && frame) return; // a draw is already on its way
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(() => {
    frame = null;
    const first = Math.max(0, Math.floor(list.scrollTop / ROW_HEIGHT) - OVERSCAN);
    const last = Math.min(view.rows.length, Math.ceil((list.scrollTop + list.clientHeight) / ROW_HEIGHT) + OVERSCAN);
    show(topButton, list.scrollTop >= list.clientHeight);
    const range = `${first}-${last}`;
    if (onlyIfMoved && range === drawnRange) return;
    drawnRange = range;
    const shown = view.rows.slice(first, last);
    canvas.replaceChildren(...shown.map((row, i) => renderRow(row, first + i, view)));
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
  });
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
}

function scrollToRow(index) {
  const top = index * ROW_HEIGHT;
  if (top < list.scrollTop) list.scrollTop = top;
  else if (top + ROW_HEIGHT > list.scrollTop + list.clientHeight) list.scrollTop = top + ROW_HEIGHT - list.clientHeight;
}

function fillDetails(children) {
  details.replaceChildren(detailsHandle, ...children);
  if (!details.hidden) return;
  show(details, true);
  // The panel covers the lower rows when it opens, so keep the chosen commit in sight.
  const index = view.indexBySha.get(view.selected);
  if (index !== undefined) scrollToRow(index);
}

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
    fillDetails(renderPending(row, { close: closeDetails, diffPane }));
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
    say('That commit is not in the branches shown.', true);
  }
}

function closeDetails() {
  clearTimeout(pendingTimer);
  Object.assign(view, { selected: null, base: null });
  show(details, false);
  list.focus();
  draw();
}

function showDetails(data) {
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
    close: closeDetails, copy, select, filesAs, diffPane,
    setFilesAs: (mode) => {
      filesAs = mode;
      send('filesAs', { mode });
      showDetails(data);
      details.querySelector('.view-as').focus();
    },
    openFile: showFile,
    fileMenu: (from, file, event) => openMenu({ x: event.clientX, y: event.clientY }, [
      { label: 'Open Changes in Editor Tab', run: () => openInTab(from, file) },
      { label: 'Open File in Editor Tab', run: () => { setBusy('openOnDisk', true); send('openOnDisk', { path: file.path }); } },
    ], event.currentTarget),
  }));
  if (!opened) return;
  details.querySelector('.files').scrollTop = scrolled;
  markOpenedFile();
  if (data.sha === 'WIP') showFile(data, opened); // it may have been edited since
}

// ---- the changes of one file ----
const keyOf = ({ base, sha }) => (sha === 'WIP' ? sha : `${base}..${sha}`);

function openInTab({ base, sha }, file) {
  setBusy('openFile', true);
  send('openFile', { base, sha, file });
}

function showFile(from, file) {
  openedFile = { key: keyOf(from), path: file.path, from };
  markOpenedFile();
  setBusy('diff', true);
  send('diff', { base: from.base, sha: from.sha, file, request: ++diffRequest });
}

function closeFile() {
  openedFile = null;
  diffRequest++; // an answer still on its way is no longer wanted
  diffPane.replaceChildren(...renderNoDiff());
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
  diffPane.replaceChildren(...renderDiff(file, diff, () => openInTab(from, file)));
  diffPane.dataset.file = `${openedFile.key} ${file.path}`;
  diffPane.querySelector('.diff-text')?.scrollTo(left, top);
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
  matchCount.textContent = view.matches ? (order.length ? `${at >= 0 ? `${at + 1} of ` : ''}${order.length} found` : 'No matches') : '';
  previous.hidden = next.hidden = !order.length;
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
  openMenu({ x, y }, menuItems(row, view.refsBySha.get(row.sha) ?? [], act, copy), list);
}

/** The commit and every loaded commit built on it. Rows list children before parents. */
function commitsAfter(sha) {
  const found = new Set([sha]);
  for (let i = view.indexBySha.get(sha) - 1; i >= 0; i--) {
    if (view.rows[i].parents.some((parent) => found.has(parent))) found.add(view.rows[i].sha);
  }
  return found;
}

letCommitsBeDragged(list, {
  rowAt,
  // The current branch first, then the ones with the newest work, then the ones that already have the commit.
  branches: (row) => {
    const newer = commitsAfter(row.sha);
    const place = (ref) => (ref.current ? -1 : view.indexBySha.get(shownSha(ref.sha)) ?? Infinity);
    return view.branches.map((ref) => ({ ...ref, hasIt: newer.has(shownSha(ref.sha)) }))
      .sort((a, b) => a.hasIt - b.hasIt || (place(a) === place(b) ? 0 : place(a) - place(b)));
  },
  drop: (sha, ref) => act('pickOnto', { sha, ref }),
});
list.addEventListener('scroll', () => draw({ onlyIfMoved: true }));
new ResizeObserver(() => draw()).observe(list);
list.addEventListener('click', (event) => {
  const row = rowAt(event);
  if (!row) return;
  const canCompare = view.selected && view.selected !== 'WIP' && row.sha !== 'WIP' && row.sha !== view.selected;
  if ((event.metaKey || event.ctrlKey) && canCompare) {
    // Compare from the older commit (lower in the list) to the newer one.
    const [newer, older] = [view.selected, row.sha].sort((a, b) => view.indexBySha.get(a) - view.indexBySha.get(b));
    Object.assign(view, { selected: newer, base: older });
    clearTimeout(pendingTimer);
    askDetails('compare', { base: older, sha: newer });
    return draw();
  }
  select(row.sha);
});
list.addEventListener('contextmenu', (event) => {
  event.preventDefault();
  const row = rowAt(event);
  if (row) showMenu(row, event.clientX, event.clientY);
});
list.addEventListener('keydown', (event) => {
  const at = view.indexBySha.get(view.selected) ?? -1;
  const page = Math.floor(list.clientHeight / ROW_HEIGHT) - 1;
  const target = { ArrowDown: at + 1, ArrowUp: at - 1, PageDown: at + page, PageUp: at - page, Home: 0, End: view.rows.length - 1 }[event.key];
  if (target !== undefined && view.rows.length) select(view.rows[Math.min(Math.max(target, 0), view.rows.length - 1)].sha);
  else if (at >= 0 && (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) {
    const box = list.getBoundingClientRect();
    showMenu(view.rows[at], box.left + 120, box.top + (at + 1) * ROW_HEIGHT - list.scrollTop);
  } else return;
  event.preventDefault();
});
searchBox.addEventListener('keydown', (event) => { if (event.key === 'Enter') stepMatch(event.shiftKey ? -1 : 1); });
addEventListener('keydown', (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key === 'f') { event.preventDefault(); searchBox.select(); }
  else if (event.key === 'Escape' && !details.hidden && !event.target.closest('dialog')) closeDetails();
});

const press = (button) => () => { if (!button.hidden && !button.disabled) button.click(); };
listenForKeys([
  { key: 'm', label: 'My branch commits on or off', run: press(mineButton) },
  { key: 'h', label: 'Hide merges on or off (one branch only)', run: press(mergesButton) },
  { key: 't', label: 'Go to the newest commit', run: () => topButton.click() },
  { key: '/', label: 'Search', run: () => searchBox.select() },
  { key: 'n', label: 'Next match', run: () => stepMatch(1) },
  { key: 'N', label: 'Previous match', run: () => stepMatch(-1) },
  { key: 'b', label: 'Choose a branch', run: () => filterPicker.focus() },
  { key: 'r', label: 'Choose repositories', run: press(reposButton) },
  { key: 'f', label: 'Fetch', run: press(gitButtons.fetch) },
  { key: 'l', label: 'Files as list or tree', run: () => details.querySelector('.view-as')?.click() },
  { key: 'c', label: 'Copy the commit ID', run: () => { if (view.selected && view.selected !== 'WIP') copy(view.selected); } },
]);

function showError({ request: failed, message }) {
  say(message, true);
  if (failed === 'stats') statsBusy = false;
  else if (failed === 'search') setBusy('search', false);
  else if (failed === 'diff') closeFile();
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
    case 'graph': if (data.request === request) showGraph(data); break;
    case 'same':
      if (data.request !== request) break;
      loaded();
      if (jumpTo) continueJump();
      else refreshUncommitted();
      if (stale && !loading) load({ quiet: true });
      draw(); // keeps "5 minutes ago" correct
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
    case 'stats': statsBusy = false; Object.assign(view.stats, data.stats); draw(); break;
    case 'results': showResults(data); break;
    case 'changed': if (loading) stale = true; else load({ quiet: true }); break;
    case 'error': showError(data); break;
  }
});
load();
