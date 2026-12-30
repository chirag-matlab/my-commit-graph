import { el, ago, fullDate, writtenOn, shortSha, avatar } from './dom.js';
import { fileTree, countFiles } from './files.js';
import { icon } from './icons.js';
import { toggleMenu } from './menu.js';
import { buttonTip } from './texts.js';

const STATUS = { A: 'Added', M: 'Modified', D: 'Deleted', R: 'Renamed', C: 'Copied', T: 'Type changed', U: 'Conflict' };

function fileButton(file, details, { openFile, fileMenu }, showFolder = true) {
  const status = file.conflict ? 'U' : file.status;
  const cut = file.path.lastIndexOf('/') + 1;
  const title = file.oldPath === file.path ? file.path : `${file.oldPath} → ${file.path}`;
  return el('li', {}, el('button', {
    class: `file file-${status}`, tip: { title, onlyIfCut: true }, 'data-path': file.path,
    onclick: () => openFile(details, file),
    oncontextmenu: (event) => { event.preventDefault(); fileMenu(details, file, event); },
  },
    el('span', { class: `status status-${status}`, tip: { title: STATUS[status] }, 'aria-label': STATUS[status] }, file.conflict ? '!' : status),
    el('span', { class: 'name' }, file.path.slice(cut)),
    el('span', { class: 'folder' }, showFolder ? file.path.slice(0, cut) : ''),
    file.added !== null && file.status !== 'D' && el('span', { class: 'plus' }, `+${file.added}`),
    file.deleted !== null && file.status !== 'A' && el('span', { class: 'minus' }, `−${file.deleted}`)));
}

function treeItems(folder, details, actions) {
  return [
    ...folder.folders.map((inner) => el('li', {}, el('details', { open: true },
      el('summary', { 'data-name': inner.name, tip: { title: inner.name, onlyIfCut: true } }, icon('chevron'), el('span', { class: 'name' }, inner.name), el('span', { class: 'quiet' }, String(countFiles(inner)))),
      el('ul', {}, ...treeItems(inner, details, actions))))),
    ...folder.files.map((file) => fileButton(file, details, actions, false)),
  ];
}

/** One button, as in Source Control: it shows the current view, and a click changes to the other one. */
export function viewAsButton(filesAs, setFilesAs) {
  const [label, other] = filesAs === 'tree' ? ['View as List', 'list'] : ['View as Tree', 'tree'];
  return el('button', { class: 'icon view-as', tip: buttonTip(filesAs), 'aria-label': label, onclick: () => setFilesAs(other) }, icon(filesAs));
}

/** details is handed back to the actions, so they know what the files belong to. */
export const fileRows = (files, details, actions, filesAs) => (filesAs === 'tree'
  ? treeItems(fileTree(files), details, actions)
  : files.map((file) => fileButton(file, details, actions)));

function commitInfo(details, select) {
  const [subject, ...rest] = details.message.split('\n');
  const body = rest.join('\n').trim();
  return el('div', { class: 'commit-info' },
    el('div', { class: 'message-box', tabindex: '0', role: 'region', 'aria-label': 'Commit message' },
      el('p', { class: 'full-subject' }, subject), body && el('pre', {}, body)),
    el('p', { class: 'person', tip: { title: details.author, text: details.email, note: fullDate(details.commitTime) } },
      avatar(details.author), el('span', {}, details.author), el('span', { class: 'quiet' }, ago(details.commitTime))),
    writtenOn(details.time, details.commitTime) && el('p', { class: 'quiet' }, writtenOn(details.time, details.commitTime)),
    details.committer !== details.author
      && el('p', { class: 'quiet' }, `Committed by ${details.committer}`),
    details.parents.length > 0 && el('p', { class: 'quiet' }, details.parents.length > 1 ? 'Parents: ' : 'Parent: ',
      ...details.parents.map((sha) => el('button', { class: 'link', onclick: () => select(sha) }, shortSha(sha)))));
}

/** A list of every commit with the same work. Each one copies its full ID. */
function copiesButton(sha, { copies, name, copy }) {
  const all = [{ sha, name }, ...copies];
  const button = el('button', {
    class: 'copies', 'aria-haspopup': 'menu', tip: buttonTip('copies'),
    onclick: () => toggleMenu(button, [
      { heading: `Same work, stored as ${all.length} commits` },
      ...all.map((one) => ({ label: shortSha(one.sha), isCode: true, detail: one.name, icon: 'copy', tip: buttonTip('copyThisId'), run: () => copy(one.sha) })),
    ]),
  }, `+${copies.length} ${copies.length === 1 ? 'copy' : 'copies'}`, icon('chevron'));
  return button;
}

/** known: { copies, name, copy, close }, where name is the branch of the shown commit. */
function panelHead({ sha, base, compared }, known, ...rest) {
  const title = compared ? `Compare ${shortSha(base)} → ${shortSha(sha)}` : sha === 'WIP' ? 'Uncommitted changes' : 'Commit';
  const isCommit = title === 'Commit';
  return el('header', {}, el('h2', {}, title),
    isCommit && el('button', { class: 'commit-id-button', 'aria-label': `Copy the commit ID ${shortSha(sha)}`, tip: buttonTip('copyId'), onclick: () => known.copy(sha) },
      el('span', { class: 'code-text' }, shortSha(sha)), icon('copy')),
    isCommit && known.copies.length > 0 && copiesButton(sha, known),
    ...rest,
    el('button', { class: 'icon', 'aria-label': 'Close details', tip: buttonTip('close'), onclick: known.close }, icon('close')));
}

/** Shown while Git reads the files of a commit. */
export function renderPending(row, { diffPane, ...known }) {
  return [
    panelHead(row, known, el('span', { class: 'file-count quiet', role: 'status' }, 'Loading files…')),
    el('div', { class: 'details-body' },
      row.sha !== 'WIP' && el('div', { class: 'commit-info' }, el('div', { class: 'message-box' }, el('p', { class: 'full-subject' }, row.subject))),
      el('div', { class: 'file-pane' }),
      diffPane),
  ];
}

/** The message, the files, and the changes of the open file, side by side. */
export function renderDetails(details, { select, openFile, fileMenu, filesAs, setFilesAs, diffPane, ...known }) {
  const count = details.files.length;
  const conflicts = details.files.filter((file) => file.conflict).length;
  return [
    panelHead(details, known, el('span', { class: 'file-count quiet' }, `${count} ${count === 1 ? 'file' : 'files'} changed`, conflicts > 0 && el('span', { class: 'conflicts' }, `, ${conflicts} ${conflicts === 1 ? 'conflict' : 'conflicts'}`)), viewAsButton(filesAs, setFilesAs)),
    el('div', { class: 'details-body' },
      details.sha !== 'WIP' && !details.compared && commitInfo(details, select),
      el('div', { class: 'file-pane' }, el('ul', { class: 'files' }, ...fileRows(details.files, details, { openFile, fileMenu }, filesAs))),
      diffPane),
  ];
}
