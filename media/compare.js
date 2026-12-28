import { el } from './dom.js';
import { fileRows, viewAsButton } from './details.js';
import { openMenu } from './menu.js';
import { menuTip } from './texts.js';
import { startTooltips } from './tooltip.js';

const MAX_OPEN_FILES = 100; // with more, the folders start closed
const vscode = acquireVsCodeApi();
const app = document.getElementById('app');
const send = (type, data = {}) => vscode.postMessage({ type, ...data });
let comparison = null;
let openedPath = null;

/** A folder row is known by its own name and the names of the folders around it. */
function folderKey(row) {
  const outer = row.parentElement.closest('details');
  return `${outer ? folderKey(outer) : ''}/${row.querySelector('summary').dataset.name}`;
}
const folderRows = () => [...app.querySelectorAll('.files details')];

function markOpenedFile() {
  for (const button of app.querySelectorAll('.file')) button.setAttribute('aria-current', String(button.dataset.path === openedPath));
}

function openChanges(file) {
  openedPath = file.path;
  markOpenedFile();
  send('openChanges', { sha: comparison.sha, file });
}

const actions = {
  openFile: (_, file) => openChanges(file),
  fileMenu: (_, file, event) => openMenu({ x: event.clientX, y: event.clientY }, [
    { label: 'Open Changes', tip: menuTip('openChanges', 'Open Changes'), run: () => openChanges(file) },
    ...(file.status === 'D' ? [] : [{ label: 'Open File', tip: menuTip('openFile', 'Open File'), run: () => send('openFile', { path: file.path }) }]),
    { label: 'Copy Path', tip: menuTip('copyPath', 'Copy Path'), run: () => send('copy', { text: file.path }) },
  ], event.currentTarget),
};

function setFilesAs(filesAs) {
  send('filesAs', { mode: filesAs });
  render({ ...comparison, filesAs });
  app.querySelector('.view-as').focus();
}

function render(next) {
  const isSame = comparison?.folder === next.folder && comparison?.branch === next.branch;
  const closed = new Set(isSame ? folderRows().filter((row) => !row.open).map(folderKey) : []);
  const scrolled = isSame ? app.querySelector('.files')?.scrollTop ?? 0 : 0;
  if (!isSame) openedPath = null;
  comparison = next;
  const { folder, branch, files, filesAs, error } = next;
  app.replaceChildren(
    el('div', { class: 'compared', tip: { title: `${folder} ↔ ${branch}`, text: 'Your files now, compared with that branch.' } },
      el('strong', {}, folder), el('span', { class: 'quiet' }, ' ↔ '), el('strong', {}, branch)),
    el('div', { class: 'files-head' },
      el('h3', { class: 'quiet', role: 'status' }, error ?? (files.length ? `${files.length} ${files.length === 1 ? 'file differs' : 'files differ'}` : 'No differences left')),
      files.length > 0 && viewAsButton(filesAs, setFilesAs)),
    el('ul', { class: 'files' }, ...fileRows(files, next, actions, filesAs)));
  for (const row of folderRows()) row.open = isSame ? !closed.has(folderKey(row)) : files.length <= MAX_OPEN_FILES;
  app.querySelector('.files').scrollTop = scrolled;
  markOpenedFile();
}

app.addEventListener('keydown', (event) => {
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (!step || !event.target.closest('.files')) return;
  const rows = [...app.querySelectorAll('.files summary, .files .file')].filter((row) => row.checkVisibility());
  rows[rows.indexOf(event.target) + step]?.focus();
  event.preventDefault();
});
addEventListener('message', ({ data }) => render(data));
startTooltips();
send('ready');
