import { el } from './dom.js';
import { icon, searchField } from './icons.js';
import { countIn } from './labels.js';
import { toggleMenu } from './menu.js';
import { timeOf, easeOf } from './motion.js';
import { picker } from './picker.js';
import { buttonTip } from './texts.js';

const GIT = { fetch: ['Fetch', 'Fetching…'], pull: ['Pull', 'Pulling…'], push: ['Push', 'Pushing…'] };

/** The number on a button opens and closes in width, so that the buttons beside it move instead of jumping. */
function showCount(node, text) {
  const isOpen = Boolean(text);
  if (isOpen === (node.dataset.shows === 'true')) { if (isOpen) node.textContent = text; return; }
  node.dataset.shows = isOpen;
  for (const animation of node.getAnimations()) animation.cancel();
  if (isOpen) node.textContent = text;
  const duration = node.isConnected ? timeOf(node, '--glide') : 0;
  if (!duration) { node.textContent = text; return; }
  const closed = { width: '0px', marginLeft: `-${getComputedStyle(node.parentElement).columnGap}`, opacity: 0 };
  const open = { width: `${node.getBoundingClientRect().width}px`, marginLeft: '0px', opacity: 1 };
  const movement = node.animate(isOpen ? [closed, open] : [open, closed], { duration, easing: easeOf(node) });
  if (!isOpen) movement.onfinish = () => { node.textContent = ''; };
}

/**
 * The bar above the commits. It shows the state it is given, and tells "on" what the user asked for:
 * repo(root), filter(value), mine(), merges(), repos(), keys(), tour(), look(), hover(), git(name), search(), step(1 or -1).
 */
export function toolbar(on) {
  let state = { look: 'compact', filter: 'all', hideMerges: false, hasFork: false, hoverScrolls: false, repoCount: 1, ahead: 0, behind: 0 };
  let working = null;

  const repoPicker = picker({ label: 'Repository', hint: 'Search repositories', tip: buttonTip('repo'), onChoose: on.repo });
  const filterPicker = picker({ label: 'Branches to show', hint: 'Search branches and tags', tip: buttonTip('branch'), onChoose: on.filter });
  repoPicker.node.hidden = true;

  const lookButton = el('button', { class: 'icon look', tip: () => buttonTip(state.look), onclick: on.look });

  const searchBox = el('input', { type: 'search', placeholder: 'Search commits', 'aria-label': 'Search commits', tip: buttonTip('search'), oninput: () => on.search() });
  searchBox.addEventListener('keydown', (event) => { if (event.key === 'Enter') on.step(event.shiftKey ? -1 : 1); });
  const matchCount = el('span', { class: 'quiet', role: 'status' });
  const previous = el('button', { class: 'icon', 'aria-label': 'Previous match', tip: buttonTip('previous'), hidden: true, onclick: () => on.step(-1) }, icon('up'));
  const next = el('button', { class: 'icon', 'aria-label': 'Next match', tip: buttonTip('next'), hidden: true, onclick: () => on.step(1) }, icon('down'));

  const waiting = (name) => ({ pull: { waiting: state.behind, alsoWaiting: state.ahead }, push: { waiting: state.ahead, alsoWaiting: state.behind } }[name]);
  const gitButtons = Object.fromEntries(Object.entries(GIT).map(([name, [word]]) => [name, el('button', {
    class: `icon ${name}`, onclick: () => on.git(name),
    tip: () => (working === name ? { title: GIT[name][1] } : buttonTip(name, waiting(name))),
  }, icon(name), el('span', { class: 'word' }, word), el('span', { class: 'count' }))]));

  const more = el('button', {
    class: 'icon more', 'aria-label': 'More', 'aria-haspopup': 'menu', tip: () => buttonTip(state.hasFork && state.hideMerges ? 'moreFiltered' : 'more'),
    onclick: () => toggleMenu(more, [
      { label: 'My branch commits', checked: state.filter === 'current', tip: buttonTip('mine'), run: on.mine },
      state.hasFork && { label: 'Hide merges', checked: state.hideMerges, tip: buttonTip('merges'), run: on.merges },
      { label: "Don't scroll on hover", checked: !state.hoverScrolls, tip: buttonTip('hover'), run: on.hover },
      '-',
      state.repoCount > 1 && { label: 'Choose repositories…', tip: buttonTip('repos'), run: on.repos },
      { label: 'Keyboard shortcuts', tip: buttonTip('keys'), run: on.keys },
      { label: 'Take the tour', tip: buttonTip('tour'), run: on.tour },
    ].filter(Boolean)),
  }, icon('more'));

  function labelGitButtons() {
    for (const [name, button] of Object.entries(gitButtons)) {
      const count = waiting(name)?.waiting;
      button.disabled = Boolean(working);
      button.classList.toggle('working', working === name);
      button.classList.toggle(`waits-${name}`, Boolean(count));
      button.setAttribute('aria-label', working === name ? GIT[name][1] : count ? `${GIT[name][0]}: ${count} waiting` : GIT[name][0]);
      showCount(button.lastChild, count ? String(count) : '');
    }
  }

  const search = searchField(searchBox, matchCount, previous, next);
  search.classList.add('search');

  return {
    node: el('div', { class: 'toolbar' }, repoPicker.node, filterPicker.node, lookButton,
      search,
      el('div', { class: 'group' }, ...Object.values(gitButtons), more)),
    searchBox,
    openFilter: () => filterPicker.open(),
    /** Only one of fetch, pull and push can run at a time. */
    setGitBusy: (name, isBusy) => { working = isBusy ? name : null; labelGitButtons(); },
    setMatches: (text, hasAny) => { matchCount.textContent = text; previous.hidden = next.hidden = !hasAny; },
    /** change: any of { filter, hideMerges, hasFork, repoCount, repos, repo, refs, head, look, hoverScrolls } */
    update: (change) => {
      state = { ...state, ...change };
      if (change.repos) {
        repoPicker.set(change.repo, [{ options: change.repos.map(({ root, name }) => ({ value: root, text: name })) }]);
        repoPicker.node.hidden = change.repos.length < 2;
      }
      if (change.refs) {
        const group = (heading, kind) => ({ heading, options: change.refs.filter((ref) => ref.kind === kind).map((ref) => ({ value: ref.full, text: ref.name })) });
        filterPicker.set(state.filter, [
          { options: [{ value: 'all', text: 'All branches' }, { value: 'current', text: `Current: ${state.head.branch ?? 'no branch'}` }] },
          group('Branches', 'branch'), group('Remotes', 'remote'), group('Tags', 'tag'),
        ]);
        const track = change.refs.find((ref) => ref.current)?.track;
        state = { ...state, ahead: countIn(track, 'ahead') || state.head.unpublished, behind: countIn(track, 'behind') };
        labelGitButtons();
      }
      filterPicker.set(state.filter);
      const word = { compact: 'Compact', timeline: 'Timeline' }[state.look];
      lookButton.setAttribute('aria-label', `${word} view. Change the view`);
      lookButton.replaceChildren(icon(state.look), el('span', { class: 'word' }, word));
      more.classList.toggle('has-filter', state.hasFork && state.hideMerges);
    },
  };
}
