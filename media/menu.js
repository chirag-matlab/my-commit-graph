import { el } from './dom.js';

let open = null;

function closeMenu() {
  if (!open) return;
  const { node, returnTo } = open;
  open = null;
  node.remove();
  returnTo?.focus();
}

/** items: [{ label, run }] or '-' for a line */
export function openMenu(x, y, items, returnTo) {
  closeMenu();
  const node = el('div', { class: 'menu', role: 'menu' }, ...items.map((item) => (item === '-'
    ? el('hr')
    : el('button', { role: 'menuitem', onclick: () => { closeMenu(); item.run(); } }, item.label))));
  node.addEventListener('keydown', (event) => {
    const buttons = [...node.querySelectorAll('button')];
    const at = buttons.indexOf(document.activeElement);
    const go = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: -1 }[event.key];
    if (go !== undefined) buttons.at(go % buttons.length).focus();
    else if (event.key === 'Escape' || event.key === 'Tab') closeMenu();
    else return;
    event.preventDefault();
    event.stopPropagation();
  });
  document.body.append(node);
  node.style.left = `${Math.max(4, Math.min(x, innerWidth - node.offsetWidth - 4))}px`;
  node.style.top = `${Math.max(4, Math.min(y, innerHeight - node.offsetHeight - 4))}px`;
  open = { node, returnTo };
  node.querySelector('button').focus();
}

addEventListener('mousedown', (event) => { if (open && !open.node.contains(event.target)) closeMenu(); });
addEventListener('blur', closeMenu);

export function menuItems(row, refs, act, copy) {
  if (row.sha === 'WIP') return [{ label: 'Stash All Changes…', run: () => act('stashSave') }];
  const { sha } = row;
  const copies = [
    { label: 'Copy Commit ID', run: () => copy(sha) },
    { label: 'Copy Message', run: () => copy(row.subject) },
  ];
  if (row.stash) {
    return [
      { label: 'Apply Stash', run: () => act('stashApply', { sha }) },
      { label: 'Delete Stash…', run: () => act('stashDrop', { sha }) }, '-', ...copies,
    ];
  }
  const others = refs.filter((ref) => !ref.current);
  const perRef = others.flatMap((ref) => [
    { label: `Check Out ${ref.name}`, run: () => act('checkoutRef', { ref: ref.full }) },
    ...(ref.kind === 'tag' ? [] : [{ label: `Merge ${ref.name} into Current…`, run: () => act('merge', { ref: ref.full }) }]),
    ...(ref.kind === 'branch' ? [{ label: `Delete ${ref.name}…`, run: () => act('deleteBranch', { ref: ref.full }) }] : []),
  ]);
  return [
    ...perRef, ...(perRef.length ? ['-'] : []),
    { label: 'Check Out Commit…', run: () => act('checkoutCommit', { sha }) },
    { label: 'New Branch Here…', run: () => act('createBranch', { sha }) },
    { label: 'New Tag Here…', run: () => act('createTag', { sha }) }, '-',
    { label: 'Cherry-Pick onto Current Branch…', run: () => act('cherryPick', { sha }) },
    { label: 'Cherry-Pick onto Another Branch…', run: () => act('pickOntoBranch', { sha }) },
    { label: 'Revert…', run: () => act('revert', { sha }) },
    { label: 'Rebase Current Branch onto This…', run: () => act('rebase', { sha }) },
    { label: 'Reset Current Branch to This…', run: () => act('reset', { sha }) }, '-', ...copies,
  ];
}
