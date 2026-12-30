import { colorize, KINDS } from './code.js';
import { el } from './dom.js';
import { buttonTip } from './texts.js';

const hint = (text) => el('p', { class: 'quiet diff-hint' }, text);

export const renderNoDiff = (text = 'Click a file to see its changes here.') => [hint(text)];

function diffLine({ kind, old, now, text }, path) {
  if (kind === '@') return el('div', { class: 'diff-part' }, text || '⋯');
  if (kind === '\\') return el('div', { class: 'diff-part' }, text);
  const change = { '+': ' is-added', '-': ' is-deleted' }[kind] ?? '';
  return el('div', { class: `diff-line${change}` },
    el('span', { class: 'line-number' }, old), el('span', { class: 'line-number' }, now),
    el('span', { class: 'sign' }, { '-': '−' }[kind] ?? kind), el('span', { class: 'code' }, ...colorize(text, path).map(([part, color]) => (color ? el('span', { class: `code-${color}` }, part) : part))));
}

/** Use the code colors of the editor's theme. Without them, the ones in tokens.css stay. */
export function colorCode(colors) {
  for (const kind of KINDS) {
    if (colors) document.body.style.setProperty(`--code-${kind}`, colors[kind] ?? 'currentcolor');
    else document.body.style.removeProperty(`--code-${kind}`);
  }
}

/** The changes of one file, with old and new line numbers. solve: { label, tip, run } for a file with conflicts. */
export function renderDiff(file, { lines, isBinary, isCut }, openInTab, solve) {
  const cut = file.path.lastIndexOf('/') + 1;
  const title = file.oldPath === file.path ? file.path : `${file.oldPath} → ${file.path}`;
  return [
    el('div', { class: 'diff-head' },
      el('h3', { tip: { title, onlyIfCut: true } }, file.path.slice(cut), el('span', { class: 'quiet' }, ` ${file.path.slice(0, cut)}`)),
      solve && el('button', { class: 'main-button', tip: solve.tip, onclick: solve.run }, solve.label),
      el('button', { tip: buttonTip('openInTab'), onclick: openInTab }, 'Open in Tab')),
    lines.length
      ? el('div', { class: 'diff-text', tabindex: '0', role: 'region', 'aria-label': `Changes in ${file.path}` },
        el('div', { class: 'diff-lines' }, ...lines.map((line) => diffLine(line, file.path)), isCut && hint(`Only the first ${lines.length} lines are shown. Open it in a tab to see the rest.`)))
      : hint(isBinary ? 'This is a binary file. Open it in a tab to see it.' : 'No lines changed. The file is empty, or only its name or permissions changed.'),
  ];
}
