import { el } from './dom.js';
import { icon } from './icons.js';
import { show } from './motion.js';
import { buttonTip } from './texts.js';

/** What the bar says about a cherry-pick: its title and the buttons it needs. */
export function pickState({ branch, left, isEmpty }) {
  const onto = `Cherry-pick onto ${branch ?? 'this commit'}`;
  if (left.length) return { title: `${onto}: ${left.length} ${left.length === 1 ? 'file still has' : 'files still have'} conflicts`, buttons: ['cancelPick'] };
  if (isEmpty) return { title: `${onto}: the branch already has this change`, buttons: ['skipPick', 'cancelPick'] };
  return { title: `${onto}: all conflicts are fixed`, buttons: ['finishPick', 'cancelPick'] };
}

const LABELS = { finishPick: 'Finish Cherry-Pick', skipPick: 'Skip', cancelPick: 'Cancel…' };

/** The same steps as menu items. */
export const pickItems = (pick, act) => pickState(pick).buttons.map((name) => ({
  label: name === 'finishPick' ? LABELS[name] : LABELS[name].replace(/…?$/, (dots) => ` Cherry-Pick${dots}`), tip: buttonTip(name), run: () => act(name, { sha: pick.sha }),
}));

/** The bar that floats over the commits while a cherry-pick waits. act(name, target) runs a Git action, open(path) opens a file. */
export function pickBar({ act, open }) {
  const node = el('div', { class: 'pick-bar moves', role: 'region', 'aria-label': 'Unfinished cherry-pick', hidden: true });
  let shown = 'null';
  let isBusy = false;
  const setBusy = (next) => { isBusy = next; node.setAttribute('aria-busy', String(next)); };
  const file = (sha, { path, state }) => el('button', {
    class: 'pick-file', tip: { title: path, text: state === 'choose' ? 'One side deleted this file, or it is not text. Click to choose what to keep.' : 'Click to open it and fix the conflicts.' },
    onclick: () => (state === 'choose' ? act('chooseVersion', { sha, path }) : open(path)),
  }, path.slice(path.lastIndexOf('/') + 1), state === 'choose' && el('span', { class: 'quiet' }, 'choose…'));
  return {
    node,
    setBusy,
    /** pick: see unfinishedPick in src/unfinished.js. Null closes the bar. */
    set(pick) {
      const next = JSON.stringify(pick ?? null);
      if (next === shown) return; // a button keeps the focus
      shown = next;
      show(node, Boolean(pick));
      if (!pick) return; // the words stay while it fades
      const { title, buttons } = pickState(pick);
      node.replaceChildren(
        icon(pick.left.length ? 'warning' : 'check'),
        el('div', { class: 'pick-words' }, el('strong', { role: 'status' }, title), el('span', { class: 'quiet pick-subject' }, pick.subject)),
        el('div', { class: 'pick-files' }, ...pick.left.map((one) => file(pick.sha, one))),
        el('div', { class: 'group' }, ...buttons.map((name, i) => el('button', {
          class: i === 0 && name !== 'cancelPick' ? 'main-button' : null, tip: buttonTip(name),
          onclick: () => { if (!isBusy) { setBusy(true); act(name, { sha: pick.sha }); } },
        }, LABELS[name]))));
      node.classList.toggle('is-ready', !pick.left.length);
    },
  };
}
