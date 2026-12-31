import { el, svg } from './dom.js';
import { findOptions } from './find.js';
import { icon, searchField } from './icons.js';
import { show } from './motion.js';
import { buttonTip, MANY_KEY } from './texts.js';

const MAX_SHOWN = 300; // as in picker.js
const commits = (count) => `${count} ${count === 1 ? 'commit' : 'commits'}`;

const ROW = 42; // --row-airy in tokens.css
const [FROM_X, TO_X, LINES_WIDTH] = [22, 138, 160];

/** Two branches side by side, with an arrow from each commit to its copy on top of the other branch. */
export function copyLines(count) {
  const y = (row) => (row - 0.5) * ROW;
  const height = (count + 2) * ROW;
  return svg('svg', { class: 'copy-lines', width: LINES_WIDTH, height, 'aria-hidden': 'true' },
    svg('path', { class: 'from-line', d: `M${FROM_X} ${ROW}V${height}` }), svg('path', { class: 'to-line', d: `M${TO_X} ${y(2)}V${height}` }),
    ...Array.from({ length: count }, (_, i) => {
      const [start, end, middle] = [y(i + 3), y(i + 2), (FROM_X + TO_X) / 2];
      const arrow = svg('g', { class: 'copy-arrow' },
        svg('path', { class: 'copy-way', pathLength: 1, d: `M${FROM_X + 8} ${start}C${middle} ${start} ${middle} ${end} ${TO_X - 13} ${end}` }),
        svg('path', { class: 'copy-head', d: `M${TO_X - 17} ${end - 4.5}l5 4.5l-5 4.5` }));
      return svg('g', {}, arrow, svg('circle', { class: 'from-dot', cx: FROM_X, cy: start, r: 5 }), svg('circle', { class: 'to-dot', cx: TO_X, cy: end, r: 5 }), svg('circle', { class: 'to-halo', cx: TO_X, cy: end, r: 8.5 }));
    }),
    svg('circle', { class: 'tip-dot', cx: TO_X, cy: y(count + 2), r: 5 }));
}

/**
 * The tray for cherry-picks. A commit gets in by dragging its row, or with add(row). It then follows the pointer,
 * and goes onto the branch that is clicked, in the tray or in the graph, or found by typing. A drag can also end on a branch.
 * branches(rows): the branches to offer, best first. compare(rows): show the difference of two. pick(shas, full): do it. hasRemote(): is there a remote to push to?
 * changed(): the commits in the tray are other ones now. newestFirst(rows), isIn(row, branch) and tipOf(branch), the message of its newest commit, are for the question.
 */
export function commitTray(list, { rowAt, branches, pick, compare, hasRemote, changed, newestFirst, isIn, tipOf }) {
  let kept = [];
  let dragged = null;
  let chosen = null;  // the branch that waits for a yes
  let offered = [];   // the branches for the commits in the tray
  let active = null;  // the branch the arrow keys are on
  let over = null;
  const panel = el('div', { class: 'tray moves', role: 'region', 'aria-label': 'Cherry-pick tray', hidden: true, inert: true });
  const follower = el('div', { class: 'follower', 'aria-hidden': 'true', hidden: true });
  const dialog = el('dialog', { class: 'help moves pick-question', 'aria-label': 'Confirm the cherry-pick' });
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); }); // the dark area around it
  dialog.addEventListener('close', () => { if (chosen) { chosen = null; render(); search.focus(); } }); // not after a yes
  document.body.append(panel, follower, dialog);

  const isCarrying = () => kept.length > 0 && !dragged && !chosen;
  const targetAt = (event) => (dragged || isCarrying() ? event.target.closest?.('[data-drop], [data-keep]') : null);
  const mark = (target) => {
    if (target === over) return;
    over?.classList.remove('drop-here');
    target?.classList.add('drop-here');
    over = target;
  };

  // ---- what the panel shows ----
  const title = (text, ...rest) => el('div', { class: 'tray-head' }, el('strong', { role: 'status' }, text), ...rest,
    el('button', { class: 'icon', 'aria-label': 'Close the tray', tip: buttonTip('closeTray'), onclick: clear }, icon('close')));
  const chips = () => el('ul', { class: 'tray-commits' }, ...kept.map((row) => el('li', {}, el('span', { class: 'tray-name', tip: { title: row.subject, onlyIfCut: true } }, row.subject),
    el('button', { class: 'icon', 'aria-label': `Take out: ${row.subject}`, onclick: () => remove(row) }, icon('close')))));
  const note = (branch) => (branch.hasIt ? 'already has it' : branch.current ? 'current' : branch.kind === 'remote' ? 'remote' : branch.isRecent ? 'recent' : '');
  const option = (branch, i) => el('div', {
    class: `drop-target${branch.hasIt ? ' has-it' : ''}`, id: `tray-${i}`, role: 'option', 'data-drop': branch.hasIt ? null : branch.full, 'aria-disabled': branch.hasIt ? 'true' : null,
    tip: { title: branch.name, onlyIfCut: true, side: true },
  }, el('span', { class: 'tray-name' }, branch.name), el('span', { class: 'quiet' }, note(branch)));

  function branchList(query) {
    const { groups, hidden } = findOptions([{ options: offered.map((branch) => ({ ...branch, text: branch.name })) }], query, MAX_SHOWN);
    const found = groups.flatMap(({ options }) => options);
    return el('div', { class: 'tray-branches', id: 'tray-branches', role: 'listbox', 'aria-label': 'Branches' }, ...found.map(option),
      !found.length && el('p', { class: 'quiet', role: 'status' }, 'Nothing matches.'), hidden > 0 && el('p', { class: 'quiet' }, `${hidden} more. Type to find them.`));
  }

  const search = el('input', {
    type: 'search', placeholder: 'Type a part of the branch name', 'aria-label': 'Search branches', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'tray-branches', 'aria-autocomplete': 'list',
    oninput: () => { panel.querySelector('.tray-branches').replaceWith(branchList(search.value)); activate(choices()[0]); },
  });
  const choices = () => [...panel.querySelectorAll('.tray-branches [data-drop]')];
  function activate(node) {
    active?.classList.remove('active');
    active = node ?? null;
    if (!node) return search.removeAttribute('aria-activedescendant');
    node.classList.add('active');
    node.scrollIntoView({ block: 'nearest' });
    search.setAttribute('aria-activedescendant', node.id);
  }

  function renderDrag() {
    panel.replaceChildren(
      el('div', { class: 'tray-zone', 'data-keep': true }, el('div', {}, el('strong', {}, kept.length ? 'Drop here to add it to the tray' : 'Drop here to search for a branch'),
        el('div', { class: 'quiet' }, kept.length ? `${commits(kept.length)} in it now` : 'It stays with you until you choose one'))),
      el('p', { class: 'quiet' }, kept.length ? 'Or drop all of them on a branch' : 'Or drop it on a branch'),
      branchList(''));
  }

  function renderSearch() {
    panel.replaceChildren(...[title(`${commits(kept.length)} to cherry-pick`), chips(),
      kept.length === 2 && el('button', { tip: buttonTip('compareTwo'), onclick: () => { const rows = kept; clear(); compare(...rows); } }, 'Compare These Two'),
      searchField(search), branchList(search.value),
      el('p', { class: 'quiet' }, `Type and press Enter, or click a branch here or in the graph. ${MANY_KEY}+click more commits to add them.`)].filter(Boolean));
    activate(choices()[0]);
  }

  /** Shows the branch as it will be: the new commits on top of its newest one. */
  function askFirst() {
    const { name, kind, isMain } = chosen;
    const all = newestFirst(kept);
    const added = all.filter((row) => !isIn(row, chosen));
    const sourceOf = (row) => row.branch?.name ?? 'a deleted branch';
    const sources = [...new Set(added.map(sourceOf))];
    const pill = (text, kind = '') => el('span', { class: `pill${kind}`, tip: { title: text, onlyIfCut: true } }, icon('branch'), el('span', { class: 'pill-name' }, text));
    const cell = (column, row, ...children) => { const node = el('div', { class: `copy-${column}` }, ...children); node.style.gridRow = row; return node; };
    const words = (text, note) => [note && el('span', { class: 'quiet copy-branch' }, note), el('span', { class: 'copy-text', tip: { title: text, onlyIfCut: true } }, text)];
    // The names are in the first row. The copies start under them, and each commit is one row lower than its copy.
    const copyGraph = () => el('div', { class: 'copy-graph', role: 'group', 'aria-label': `From ${sources.join(', ')} to ${name}` },
      copyLines(added.length),
      cell('from', 1, sources.length > 1 ? el('strong', {}, `${sources.length} branches`) : pill(sources[0])), cell('to', 1, pill(name, ' current')),
      ...added.flatMap((row, i) => [cell('to', i + 2, ...words(row.subject)), cell('from', i + 3, ...words(row.subject, sources.length > 1 && sourceOf(row)))]),
      cell('to quiet', added.length + 2, ...words(tipOf(chosen) ?? 'The newest commit it has now')));
    const about = [
      added.length < all.length && `${commits(all.length - added.length)} already there, so left out.`,
      isMain && `${name} is a main branch.`, kind === 'remote' && 'This branch is only on the remote, so a branch is made on this computer first.', hasRemote() && 'Nothing is pushed.',
    ].filter(Boolean);
    const yes = el('button', { class: 'main-button', onclick: finish }, `Cherry-Pick ${commits(added.length)}`);
    dialog.replaceChildren(el('div', { class: 'help-body' }, el('h2', {}, `Add ${commits(added.length)} to ${name}?`),
      copyGraph(),
      ...about.map((text) => el('p', { class: 'quiet' }, text)),
      el('div', { class: 'dialog-buttons' }, el('button', { onclick: () => dialog.close() }, 'Cancel'), yes)));
    dialog.showModal();
    yes.focus();
  }

  function render() {
    mark(null);
    active = null;
    const isOpen = Boolean(dragged || kept.length);
    show(panel, isOpen);
    if (!isCarrying()) follower.hidden = true;
    if (!isOpen) return; // the words stay while it closes
    follower.textContent = kept.length === 1 ? kept[0].subject : commits(kept.length);
    offered = branches([...new Set([...kept, ...(dragged ? [dragged] : [])])]);
    if (dragged) renderDrag(); else renderSearch();
    if (chosen) askFirst();
  }

  // ---- what the user does ----
  const has = (sha) => kept.some((row) => row.sha === sha);
  function set(rows) {
    kept = rows;
    chosen = null;
    if (!rows.length) search.value = '';
    render();
    changed();
  }
  function clear() {
    if (!kept.length) return;
    set([]);
    list.focus();
  }
  function remove(row) {
    if (kept.length === 1) return clear();
    set(kept.filter(({ sha }) => sha !== row.sha));
    search.focus();
  }
  function add(...rows) {
    set([...kept, ...rows.filter(({ sha }) => !has(sha))]);
    search.focus();
  }
  function choose(full) {
    const branch = offered.find((one) => one.full === full);
    chosen = branch && !branch.hasIt ? branch : null;
    render();
    if (branch?.hasIt) panel.querySelector('.tray-head strong').textContent = `${branch.name} already has ${kept.length === 1 ? 'this commit' : 'these commits'}`;
  }
  function finish() {
    const [shas, { full }] = [newestFirst(kept).map(({ sha }) => sha).reverse(), chosen];
    clear();
    dialog.close();
    pick(shas, full);
  }

  function endDrag() {
    if (!dragged) return;
    list.querySelector('.dragging')?.classList.remove('dragging');
    dragged = null;
    render();
  }
  list.addEventListener('dragstart', (event) => {
    const row = rowAt(event);
    if (!row) return;
    dragged = row;
    chosen = null;
    follower.hidden = true;
    event.dataTransfer.effectAllowed = 'copy';
    event.dataTransfer.setData('text/plain', row.sha);
    const label = el('div', { class: 'drag-label' }, row.subject);
    document.body.append(label);
    event.dataTransfer.setDragImage(label, 12, 12);
    // Changing the page during dragstart cancels the drag in Chrome, so the panel comes right after it.
    setTimeout(() => {
      label.remove();
      if (!dragged) return;
      event.target.classList.add('dragging');
      render();
    });
  });
  addEventListener('dragover', (event) => {
    const target = targetAt(event);
    mark(target);
    if (!target) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  });
  addEventListener('drop', (event) => {
    const target = targetAt(event);
    if (!target) return;
    event.preventDefault();
    const [row, full] = [dragged, target.dataset.drop];
    endDrag();
    add(row);
    if (full) choose(full);
  });
  addEventListener('dragend', endDrag);

  addEventListener('mousemove', (event) => {
    endDrag(); // no dragend comes when the row was redrawn, but the mouse only moves again after a drag
    if (!isCarrying()) return;
    mark(targetAt(event));
    // On the left of the pointer when it is on the right side, so that it never covers the names in the tray.
    const isRight = event.clientX > innerWidth / 2;
    follower.style.transform = `translate(${event.clientX}px, ${event.clientY}px) translate(${isRight ? 'calc(-100% - 14px)' : '14px'}, 12px)`;
    follower.hidden = false;
  });
  document.documentElement.addEventListener('mouseleave', () => { follower.hidden = true; });
  // Before the click reaches the row under a label, which would open the commit.
  addEventListener('click', (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return; // that adds a commit
    const full = isCarrying() && targetAt(event)?.dataset.drop;
    if (!full) return;
    event.preventDefault();
    event.stopPropagation();
    choose(full);
  }, true);
  search.addEventListener('keydown', (event) => {
    const all = choices();
    const at = all.indexOf(active);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') activate(all.at((at + (event.key === 'ArrowDown' ? 1 : -1)) % all.length));
    else if (event.key === 'Enter') { if (active && !event.isComposing) choose(active.dataset.drop); }
    else return;
    event.preventDefault();
  });
  addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !kept.length || dragged || event.target.closest('dialog, .menu, .picker')) return;
    event.preventDefault();
    event.stopPropagation(); // the panel with the details stays open
    clear();
  }, true);

  return { add, has, clear, last: () => kept.at(-1), toggle: (row) => (has(row.sha) ? remove(row) : add(row)) };
}
