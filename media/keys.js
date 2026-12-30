import { el } from './dom.js';
import { MANY_KEY } from './texts.js';

/** shortcuts: [{ key, label, run }]. Plain keys work anywhere except while typing or choosing. */
export function listenForKeys(shortcuts) {
  const help = el('dialog', { class: 'help moves', 'aria-label': 'Keyboard shortcuts' },
    el('div', { class: 'help-body' }, el('h2', {}, 'Keyboard shortcuts'),
    el('dl', {}, ...[...shortcuts, { key: '↑ ↓', label: 'Move between commits' }, { key: 'Esc', label: 'Close details' }, { key: `${MANY_KEY}+Click`, label: 'Put a commit in the tray, or take it out' }, { key: 'Shift+Click', label: 'Put every commit up to this one in the tray' }, { key: 'Drag', label: 'Drop a commit in the tray or on a branch, to cherry-pick it' }]
      .flatMap(({ key, label }) => [el('dt', {}, el('kbd', {}, key)), el('dd', {}, label)])),
    el('form', { method: 'dialog' }, el('button', {}, 'Close'))));
  help.addEventListener('click', (event) => { if (event.target === help) help.close(); }); // the dark area around it
  document.body.append(help);
  const openHelp = () => { if (!help.open) help.showModal(); };
  const all = [...shortcuts, { key: '?', run: openHelp }];

  addEventListener('keydown', (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
    if (event.target.closest('input, dialog, .menu')) return;
    const shortcut = all.find(({ key }) => key === event.key);
    if (!shortcut) return;
    event.preventDefault();
    shortcut.run();
  });
  return { openHelp };
}
