import { el } from './dom.js';

/** shortcuts: [{ key, label, run }]. Plain keys work anywhere except while typing or choosing. */
export function listenForKeys(shortcuts) {
  const help = el('dialog', { class: 'help', 'aria-label': 'Keyboard shortcuts' },
    el('h2', {}, 'Keyboard shortcuts'),
    el('dl', {}, ...[...shortcuts, { key: '↑ ↓', label: 'Move between commits' }, { key: 'Esc', label: 'Close details' }, { key: 'Drag', label: 'Drop a commit on a branch to cherry-pick it' }]
      .flatMap(({ key, label }) => [el('dt', {}, el('kbd', {}, key)), el('dd', {}, label)])),
    el('form', { method: 'dialog' }, el('button', {}, 'Close')));
  document.body.append(help);
  const all = [...shortcuts, { key: '?', run: () => help.showModal() }];

  addEventListener('keydown', (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
    if (event.target.closest('input, select, dialog, .menu')) return;
    const shortcut = all.find(({ key }) => key === event.key);
    if (!shortcut) return;
    event.preventDefault();
    shortcut.run();
  });
}
