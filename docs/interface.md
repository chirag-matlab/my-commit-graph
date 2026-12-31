# Rules for the interface

For anyone, person or agent, who changes something the user sees in `media/`.

## What opens with a movement must close with one

**This is a must.** Anything that has an open animation also has a close animation. It never just disappears. This holds for menus, dialogs, panels, bars, messages, tooltips and anything new.

- Give the element the class `moves`, and open and close it with `show(node, isOpen)` from `media/motion.js`. For a `<dialog class="moves">`, use `showModal()` and `close()`. The CSS plays both directions.
- Set where it comes from with `--from` in `graph.css`, as in `.menu.moves { --from: translateY(-4px); }`. It leaves the same way.
- Do not close it with `remove()` or `display: none`, and do not empty it when it closes: the words stay while it fades.
- A dialog's `::backdrop` needs both movements too. See `.help::backdrop`.
- Check every way to close it: its button, Esc, a click outside, and when an action ends.

`appear()` is only for new content in a place that is already open. It has no closing, so never use it to open something.

## Movement

- Times and easing come from `tokens.css`: `--open` and `--close` for opening and closing, `--glide` and `--travel` for rows and labels that move. The steps of the six actions are in `media/scenes.js`.
- Reduce Motion sets those times to 0. An endless animation needs its own rule under `.vscode-reduce-motion`.
- Movement shows what an action did. A change from somewhere else is just there.
- **What an action pushes aside moves too.** When a commit or label comes or goes, everything beside it moves from its old place to its new one: rows, lines, dots, labels, messages, day headings and buttons. A new thing fades or grows in, and an old one fades out. Nothing jumps, not even a color.
- **Each action has its own animation**, chosen with the owner: cherry-pick, pull, push, revert, delete, and delete and keep changes. No box flies over the graph, one thing happens at a time, and nothing covers a message. A click or a scroll ends the animation at once.
- **Lines never move sideways** when a commit comes or goes. `keepLanes` in `media/lines.js` sees to that.
- A line of the graph is known by the commit it starts from, not by its lane or color, because those change with every commit. See `media/lines.js`.

## Layout

- Nothing that appears may move the rows. Menus, bars and messages float over the list.
- Messages of success have no extra buttons.
- Only the user's own branch has color. Other lines are grey until the user points at them or chooses a commit.

## Colors and sizes

- Colors, text sizes, corners, shadows and times come from `tokens.css`, which takes its colors from the editor's theme.
- Buttons are round: `main-button` for the one main action, a quiet fill for the others, and `icon` for a button without a background. Every search input goes in `searchField()` from `icons.js`.
- Check `dark`, `light`, `hc` and `hc-light` with `node test/preview.js <repository>`.

## Words

- Every button has a tooltip from `texts.js`: what it does, and what stays the same.
- Simple English, and no Git terms where a plain word works.
- Everything works with the keyboard, and has a label for screen readers.
