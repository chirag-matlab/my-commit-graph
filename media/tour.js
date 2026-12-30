import { el } from './dom.js';
import { icon } from './icons.js';
import { appear } from './motion.js';
import { MANY_KEY } from './texts.js';
import { copyLines } from './tray.js';

const GAP = 12;
const ROOM = 6; // between the frame and what it is around

const sample = (kind, ...children) => el('div', { class: `tour-sample ${kind}`, 'aria-hidden': 'true' }, ...children);
const pill = (name, kind = '') => el('span', { class: `pill${kind}` }, icon('branch'), el('span', { class: 'pill-name' }, name));

/**
 * What a new user cannot guess. at: what the step points to (nothing when it is not on this page), draw: a small picture of it.
 * action: a second button, for something outside this page.
 */
const ALL_STEPS = [
  {
    title: 'Your branch is the one in color',
    text: 'Follow the colored line to see your own work. Other branches stay grey until you point at them. Click any commit to read its changes.',
    at: (list) => list.querySelector('.row > .graph'),
    isColumn: true, // the whole graph, from top to bottom
  },
  {
    title: 'Cherry-pick one commit, or many',
    text: `${MANY_KEY}+click the commits you want, or drag them. Shift+click adds everything in between. Then type a branch name. You see where each copy goes before anything changes.`,
    at: (list) => list.querySelector('.row[draggable]'),
    draw: () => sample('copy-picture', pill('fix/cart'), copyLines(1), pill('release', ' current')),
  },
  {
    title: 'Fix conflicts without getting lost',
    text: 'When a cherry-pick stops, this bar floats over the graph. It lists the files to fix, and then finishes the cherry-pick for you. Cancel puts the branch back to how it was.',
    draw: () => sample('bar', icon('warning'), el('strong', {}, '1 file still has conflicts'), el('span', { class: 'tour-button' }, 'cart.js'), el('span', { class: 'tour-button' }, 'Cancel…')),
  },
  {
    title: 'Take a commit out again',
    text: 'Right-click a commit of your branch and choose Delete Commit. You confirm first, your uncommitted work stays, and Undo brings the commit back.',
    at: (list) => (list.querySelector('.pill.current') ?? list.querySelector('.dot.own'))?.closest('.row'),
    draw: () => sample('menu-picture', el('span', {}, 'Revert…'), el('span', { class: 'is-chosen' }, 'Delete Commit…')),
  },
  {
    title: 'Update any branch from where you are',
    text: 'In the sidebar, point at a branch to fetch, pull or push only that one. You stay on the branch you are on.',
    draw: () => sample('branch-row', icon('branch'), el('strong', {}, 'main'), el('span', { class: 'waits-pull' }, '↓3'), el('span', { class: 'tour-icons' }, icon('fetch'), icon('pull'), icon('push'))),
    action: { label: 'Show Me the Sidebar', name: 'sidebar' },
  },
];
/** The JetBrains version has no sidebar. */
const STEPS = ALL_STEPS.filter(({ action }) => action?.name !== 'sidebar' || !document.body.classList.contains('no-sidebar'));

/** A short tour of the page for a new user. ended(): it was finished or skipped. openSidebar(): show the branches there. */
export function tour(list, { ended, openSidebar }) {
  const frame = el('div', { class: 'tour-frame' });
  const card = el('div', { class: 'tour-card' });
  // A modal dialog keeps the keyboard in the card, and a click beside it cannot start anything.
  const dialog = el('dialog', { class: 'tour moves', 'aria-labelledby': 'tour-title', 'aria-describedby': 'tour-text' }, frame, card);
  document.body.append(dialog);
  let at = -1; // -1 is the welcome
  let target = null;

  function place() {
    if (!dialog.open) return;
    target?.classList.remove('tour-target');
    target = STEPS[at]?.at?.(list) ?? null;
    target?.classList.add('tour-target');
    const view = list.getBoundingClientRect();
    const edges = target?.getBoundingClientRect();
    const box = edges && STEPS[at].isColumn ? new DOMRect(edges.left, view.top + ROOM, edges.width, view.height - 2 * ROOM) : edges;
    const isSeen = box && box.bottom > view.top && box.top < view.bottom;
    frame.classList.toggle('is-around', Boolean(isSeen));
    const put = (node, values) => { for (const [name, value] of Object.entries(values)) node.style[name] = `${value}px`; };
    if (!isSeen) {
      put(frame, { left: innerWidth / 2, top: innerHeight / 2, width: 0, height: 0 });
      return put(card, { left: (innerWidth - card.offsetWidth) / 2, top: Math.max(GAP, (innerHeight - card.offsetHeight) / 2) });
    }
    const left = Math.max(2, box.left - ROOM);
    put(frame, { left, top: box.top - ROOM / 2, width: Math.min(innerWidth - 2, box.right + ROOM) - left, height: box.height + ROOM });
    if (STEPS[at].isColumn) return put(card, { left: Math.min(box.right + ROOM + GAP, innerWidth - card.offsetWidth - GAP), top: Math.min(box.top + 60, innerHeight - card.offsetHeight - GAP) });
    const below = box.bottom + GAP;
    const top = below + card.offsetHeight <= innerHeight - GAP ? below : box.top - GAP - card.offsetHeight;
    // A row is as wide as the page, so the card goes under its message.
    const wanted = box.width > card.offsetWidth ? box.left + 120 : box.right - card.offsetWidth;
    return put(card, { left: Math.max(GAP, Math.min(wanted, innerWidth - card.offsetWidth - GAP)), top: Math.max(GAP, top) });
  }

  function go(next) {
    at = next;
    const step = STEPS[at];
    const isLast = at === STEPS.length - 1;
    const forward = el('button', { class: 'main-button', onclick: () => (isLast ? dialog.close() : go(at + 1)) }, !step ? 'Show Me' : isLast ? 'Done' : 'Next');
    const parts = step
      ? [el('div', { class: 'tour-head' }, el('span', { class: 'quiet' }, `${at + 1} of ${STEPS.length}`), !isLast && el('button', { class: 'link', onclick: () => dialog.close() }, 'Skip')),
        el('h2', { id: 'tour-title' }, step.title), step.draw?.(), el('p', { id: 'tour-text' }, step.text),
        isLast && el('p', { class: 'quiet' }, 'You can take this tour again from the … menu.'),
        el('div', { class: 'tour-buttons' },
          el('span', { class: 'tour-dots', 'aria-hidden': 'true' }, ...STEPS.map((_, i) => el('i', { class: i === at ? 'is-here' : null }))),
          at > 0 && el('button', { onclick: () => go(at - 1) }, 'Back'),
          step.action && el('button', { onclick: () => { dialog.close(); openSidebar(); } }, step.action.label), forward)]
      : [el('h2', { id: 'tour-title' }, 'Welcome to My Commit Graph'),
        el('p', { id: 'tour-text' }, `See ${STEPS.length} things you can do here that are easy to miss. It takes less than a minute, and nothing in your project changes.`),
        el('div', { class: 'tour-buttons' }, el('button', { onclick: () => dialog.close() }, 'Not Now'), forward)];
    card.replaceChildren(...parts.filter(Boolean));
    place();
    appear(...card.children);
    forward.focus();
  }

  dialog.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowRight' && at < STEPS.length - 1) go(at + 1);
    else if (event.key === 'ArrowLeft' && at > 0) go(at - 1);
    else return;
    event.preventDefault();
  });
  dialog.addEventListener('close', () => {
    target?.classList.remove('tour-target');
    target = null;
    ended();
    list.focus();
  });
  addEventListener('resize', place);

  return {
    /** isNew: say hello first. Someone who asks for the tour starts with the first step. */
    start({ isNew = false } = {}) {
      if (document.querySelector('dialog[open]')) return;
      dialog.showModal();
      go(isNew ? -1 : 0);
    },
    place,
  };
}
