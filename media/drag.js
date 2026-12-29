import { el } from './dom.js';
import { show } from './motion.js';

/**
 * Drag a commit row onto a branch. While dragging, a panel lists the branches,
 * and branch labels in the graph accept the commit too.
 */
export function letCommitsBeDragged(list, { rowAt, branches, drop }) {
  let dragged = null;
  const panel = el('div', { class: 'drop-panel moves', hidden: true, inert: true });
  document.body.append(panel);
  let over = null;

  const targetAt = (event) => (dragged ? event.target.closest?.('[data-drop]') : null);
  const mark = (target) => {
    if (target === over) return;
    over?.classList.remove('drop-here');
    target?.classList.add('drop-here');
    over = target;
  };
  const finish = () => {
    if (!dragged) return;
    mark(null);
    show(panel, false);
    list.querySelector('.dragging')?.classList.remove('dragging');
    dragged = null;
  };

  list.addEventListener('dragstart', (event) => {
    const row = rowAt(event);
    if (!row) return;
    dragged = row;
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
      panel.replaceChildren(
        el('strong', {}, 'Drop on a branch to cherry-pick'),
        el('p', { class: 'quiet' }, 'You stay on your branch. Press Esc to cancel.'),
        ...branches(row).map((branch) => el('div', { class: `drop-target${branch.hasIt ? ' has-it' : ''}`, 'data-drop': branch.hasIt ? null : branch.full },
          el('span', { class: 'drop-name' }, branch.name),
          el('span', { class: 'quiet' }, branch.hasIt ? 'already has it' : branch.current ? 'current' : ''))));
      panel.scrollTop = 0;
      show(panel, true);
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
    const { sha } = dragged;
    const ref = target.dataset.drop;
    finish();
    drop(sha, ref);
  });
  addEventListener('dragend', finish);
  addEventListener('mousemove', finish); // no dragend comes when the row was redrawn, but the mouse only moves again after a drag
}
