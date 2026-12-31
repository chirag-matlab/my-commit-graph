import { el } from './dom.js';
import { icon } from './icons.js';
import { show } from './motion.js';
import { pickItems } from './pickBar.js';
import { menuTip } from './texts.js';

const EDGE = 4; // the smallest gap to the edge of the page, and between a menu and its button

// One node for every menu, so that a menu opened during the closing of another turns it around.
const node = el('div', { class: 'menu moves', hidden: true, inert: true });
document.body.append(node);
let open = null;

export function closeMenu() {
  if (!open) return;
  const { returnTo } = open;
  open = null;
  show(node, false);
  returnTo?.focus();
}

function menuItem(item, hasChecks) {
  if (item === '-') return el('hr');
  if (item.heading) return el('p', { class: 'menu-heading quiet' }, item.heading);
  const canCheck = item.checked !== undefined;
  return el('button', {
    role: canCheck ? 'menuitemcheckbox' : 'menuitem', 'aria-checked': canCheck ? String(item.checked) : null, tabindex: '-1', 'aria-disabled': item.isOff ? 'true' : null, tip: item.tip && { ...item.tip, side: true },
    onclick: () => { if (item.isOff) return; closeMenu(); item.run(); },
  },
  hasChecks && el('span', { class: 'menu-check' }, item.checked && icon('check')),
  el('span', { class: `menu-label${item.isCode ? ' code-text' : ''}` }, item.label),
  item.detail && el('span', { class: 'menu-detail quiet' }, item.detail),
  item.icon && icon(item.icon));
}

function placeMenu({ x, y, beside }) {
  const box = beside?.getBoundingClientRect();
  const fits = (top) => top + node.offsetHeight <= innerHeight - EDGE;
  const left = box ? box.left : x;
  const below = box ? box.bottom + EDGE : y;
  const isAbove = Boolean(box) && !fits(below);
  const top = isAbove ? box.top - EDGE - node.offsetHeight : Math.min(below, innerHeight - node.offsetHeight - EDGE);
  node.classList.toggle('opens-up', isAbove);
  node.style.left = `${Math.max(EDGE, Math.min(left, innerWidth - node.offsetWidth - EDGE))}px`;
  node.style.top = `${Math.max(EDGE, top)}px`;
}

/**
 * place: { x, y }, or { beside } to open next to a button without covering it.
 * items: '-' for a line, { heading }, or { label, run, tip, checked, detail, icon, isCode, isOff }. isOff: it cannot be used now, and the tooltip says why
 */
export function openMenu(place, items, returnTo = place.beside) {
  open = { returnTo, beside: place.beside };
  node.setAttribute('role', 'menu');
  node.replaceChildren(...items.map((item) => menuItem(item, items.some(({ checked }) => checked !== undefined))));
  node.style.maxHeight = place.beside ? `${Math.max(place.beside.getBoundingClientRect().top, innerHeight - place.beside.getBoundingClientRect().bottom) - 2 * EDGE}px` : '';
  show(node, true);
  placeMenu(place);
  node.scrollTop = 0;
  node.querySelector('button').focus();
}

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
// The button of an open menu closes it with its own click.
addEventListener('mousedown', (event) => { if (open && !node.contains(event.target) && !open.beside?.contains(event.target)) closeMenu(); });
addEventListener('blur', closeMenu);

/** For a button that opens a menu and closes it again. */
export const toggleMenu = (button, items) => (open?.beside === button ? closeMenu() : openMenu({ beside: button }, items));

/** One Git action, with the explanation of what it does. */
const action = (act, name, label, target) => ({ label, tip: menuTip(name, label.replace('…', '')), run: () => act(name, target) });

export function menuItems(row, refs, act, copy, { canDelete, newestOf = [], olderOf, canPull, pick, addToTray }) {
  if (row.sha === 'WIP' && pick) return pickItems(pick, act); // Git cannot stash until it is finished
  if (row.sha === 'WIP') return [action(act, 'stashSave', 'Stash All Changes…')];
  const { sha } = row;
  const copies = [
    { label: 'Copy Commit ID', tip: menuTip('copyId', 'Copy Commit ID'), run: () => copy(sha) },
    { label: 'Copy Message', tip: menuTip('copyMessage', 'Copy Message'), run: () => copy(row.subject) },
  ];
  if (row.stash) return [action(act, 'stashApply', 'Apply Stash', { sha }), action(act, 'stashDrop', 'Delete Stash…', { sha }), '-', ...copies];
  const perRef = refs.filter((ref) => !ref.current).flatMap((ref) => [
    action(act, 'checkoutRef', `Check Out ${ref.name}`, { ref: ref.full }),
    ...(ref.kind === 'tag' ? [] : [action(act, 'merge', `Merge ${ref.name} into Current…`, { ref: ref.full })]),
    ...(ref.kind === 'branch' ? [action(act, 'deleteBranch', `Delete ${ref.name}…`, { ref: ref.full })] : []),
  ]);
  return [
    ...(canPull ? [action(act, 'pullTo', 'Pull Up to Here', { sha }), '-'] : []),
    ...perRef, ...(perRef.length ? ['-'] : []),
    action(act, 'checkoutCommit', 'Check Out Commit…', { sha }),
    action(act, 'createBranch', 'New Branch Here…', { sha }),
    action(act, 'createTag', 'New Tag Here…', { sha }), '-',
    action(act, 'cherryPick', 'Cherry-Pick onto Current Branch…', { sha }),
    { ...action(act, 'pickOntoBranch', 'Cherry-Pick onto Another Branch…'), run: addToTray },
    action(act, 'revert', 'Revert…', { sha }),
    ...(canDelete ? [action(act, 'deleteCommit', 'Delete Commit…', { sha })] : newestOf.map((ref) => ({ ...action(act, 'deleteCommit', `Delete Commit from ${ref.name}…`, { sha, ref: ref.full }), tip: menuTip('deleteElsewhere', `Delete Commit from ${ref.name}`) }))),
    ...(olderOf ? [{ label: 'Delete Commit…', isOff: true, tip: { title: 'Delete Commit', text: `This commit is on ${olderOf}. Check out ${olderOf} first to delete it.` } }] : []),
    action(act, 'rebase', 'Rebase Current Branch onto This…', { sha }),
    action(act, 'reset', 'Reset Current Branch to This…', { sha }), '-', ...copies,
  ];
}
