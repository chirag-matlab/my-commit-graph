import { el } from './dom.js';
import { findOptions } from './find.js';
import { icon, searchField } from './icons.js';
import { show } from './motion.js';

const EDGE = 4;
const MAX_HEIGHT = 400;
const OPTION = 32; // --control-l in tokens.css
const MAX_SHOWN = 300; // more would make each typed letter slow
let count = 0;

/** A button that opens a list with a search box. label: what it chooses, hint: the words in the empty search box. */
export function picker({ label, hint, tip, onChoose }) {
  const id = `picker-${++count}`;
  const name = el('span', { class: 'picker-name' });
  const button = el('button', { class: 'picker-button', tip, 'aria-haspopup': 'listbox', 'aria-expanded': 'false', onclick: () => (isOpen ? close() : open()) }, name, icon('chevron'));
  const search = el('input', { type: 'search', placeholder: hint, role: 'combobox', 'aria-label': hint, 'aria-expanded': 'true', 'aria-controls': id, 'aria-autocomplete': 'list', oninput: () => { active = null; draw(); list.scrollTop = 0; } });
  const list = el('div', { class: 'picker-list', id, role: 'listbox', 'aria-label': label });
  const panel = el('div', { class: 'picker moves', hidden: true }, searchField(search), list);
  document.body.append(panel);
  let groups = [];
  let value = null;
  let active = null; // the value of the option the arrow keys are on
  let isOpen = false;

  const options = () => [...list.querySelectorAll('[role=option]')];

  function mark(option, { scroll = true } = {}) {
    list.querySelector('.active')?.classList.remove('active');
    active = option?.dataset.value ?? null;
    if (!option) return search.removeAttribute('aria-activedescendant');
    option.classList.add('active');
    search.setAttribute('aria-activedescendant', option.id);
    if (scroll) option.scrollIntoView({ block: 'nearest' });
  }

  function draw() {
    const found = findOptions(groups, search.value, MAX_SHOWN, value);
    let at = 0;
    list.replaceChildren(...found.groups.flatMap(({ heading, options: some }) => [
      heading && el('p', { class: 'picker-heading quiet', 'aria-hidden': 'true' }, heading),
      ...some.map(({ value: one, text }) => el('div', {
        class: 'picker-option', role: 'option', id: `${id}-${at++}`, 'data-value': one, 'aria-selected': String(one === value), tip: { title: text, onlyIfCut: true, side: true },
      }, el('span', { class: 'menu-check' }, one === value && icon('check')), el('span', { class: 'picker-text' }, text))),
    ]).filter(Boolean),
    ...(at ? [] : [el('p', { class: 'picker-heading quiet', role: 'status' }, 'Nothing matches.')]),
    ...(found.hidden ? [el('p', { class: 'picker-heading quiet' }, `${found.hidden} more. Type to find them.`)] : []));
    const all = options();
    mark(all.find((option) => option.dataset.value === active) ?? (search.value ? all[0] : all.find((option) => option.dataset.value === value) ?? all[0]));
  }

  function open() {
    isOpen = true;
    search.value = '';
    active = null;
    button.setAttribute('aria-expanded', 'true');
    show(panel, true);
    const box = button.getBoundingClientRect();
    panel.style.height = ''; // the height is set once, so the list does not jump while the user types
    draw();
    panel.style.top = `${box.bottom + EDGE}px`;
    panel.style.maxHeight = `${Math.min(MAX_HEIGHT, innerHeight - box.bottom - 3 * EDGE)}px`;
    panel.style.left = `${Math.max(EDGE, Math.min(box.left, innerWidth - panel.offsetWidth - EDGE))}px`;
    panel.style.height = `${panel.offsetHeight}px`;
    mark(list.querySelector('.active'));
    search.focus();
  }

  function close({ focus = true } = {}) {
    if (!isOpen) return;
    isOpen = false;
    button.setAttribute('aria-expanded', 'false');
    show(panel, false);
    if (focus) button.focus();
  }

  function choose(option) {
    if (!option) return;
    const chosen = option.dataset.value;
    close();
    if (chosen !== value) onChoose(chosen);
  }

  list.addEventListener('click', (event) => choose(event.target.closest('[role=option]')));
  list.addEventListener('pointermove', (event) => { const option = event.target.closest('[role=option]'); if (option && option.dataset.value !== active) mark(option, { scroll: false }); });
  panel.addEventListener('keydown', (event) => {
    const all = options();
    const at = all.findIndex((option) => option.classList.contains('active'));
    const page = Math.max(1, Math.floor(list.clientHeight / OPTION) - 1);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, PageDown: Math.min(at + page, all.length - 1), PageUp: Math.max(at - page, 0) }[event.key];
    if (to !== undefined) { if (all.length) mark(all.at(to % all.length)); }
    else if (event.key === 'Enter') choose(all[at]);
    else if (event.key === 'Escape' || event.key === 'Tab') close();
    else return event.stopPropagation(); // typed letters are not shortcuts
    event.preventDefault();
    event.stopPropagation();
  });
  addEventListener('mousedown', (event) => { if (isOpen && !panel.contains(event.target) && !button.contains(event.target)) close({ focus: false }); });
  addEventListener('blur', () => close({ focus: false }));

  return {
    node: button,
    open,
    /** Show other options, or another one as chosen. An open list keeps what the user typed. */
    set: (nextValue, nextGroups = groups) => {
      const isSame = nextValue === value && nextGroups === groups;
      value = nextValue;
      groups = nextGroups;
      const chosen = groups.flatMap((group) => group.options).find((option) => option.value === value);
      name.textContent = chosen?.text ?? '';
      button.setAttribute('aria-label', `${label}: ${chosen?.text ?? ''}`);
      if (isOpen && !isSame) draw();
    },
  };
}
