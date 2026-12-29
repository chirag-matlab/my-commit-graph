# New Look and Design System Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give My Commit Graph two calm views, colour only for the checked-out branch, tooltips on everything, and movement that both opens and closes.

**Architecture:** The host (`src/`) decides facts that need Git: which time, which commits are the branch's own, and the branch names of hidden copies. The page (`media/`) draws them. New page logic without a DOM goes into small modules without imports, so Node can test it. Opening and closing is CSS only (`@starting-style` and `allow-discrete`), switched by the `hidden` attribute.

**Tech Stack:** Plain JavaScript, CSS, Git, `node --test`. No dependency, no build step.

**Spec:** `docs/superpowers/specs/2026-12-28-design-system-design.md`. Read it before each task. It has all sizes, texts and special cases.

## Global Constraints

- No new dependency and no build step. `src/` is CommonJS and runs on Node 20 (no `Map.groupBy`). `media/` is ES modules.
- VS Code 1.90 = Chromium 122. Allowed: `@starting-style`, `transition-behavior: allow-discrete`, `overlay`, `color-mix`, `inert`, `:has`. Not allowed: `light-dark()`, CSS anchor positioning.
- Strict content security policy: no inline styles or scripts in HTML. `node.style.x = …` from a script is fine. Text only through `textContent` or `append`.
- Open 150 ms, close 100 ms, tooltip delay 400 ms.
- Space 4/8/12/16. Heights 22/28/48/38/36. Corners 4/6/8/full. Text 1, 0.92, 1.1. Weights 400/600. One shadow.
- Themes: `body.vscode-light`, `.vscode-dark`, `.vscode-high-contrast`, `.vscode-high-contrast-light`. Reduce motion: `body.vscode-reduce-motion` and `prefers-reduced-motion`.
- Source files under 800 lines. Comments say only why.
- Tests check what the user sees and are named after it. Run each new test on the old code first. It must fail for the real reason.
- The full `npm test` takes about 35 seconds. In a task, run only the named test files. Run the full set once at the end of the task.
- Work on `design-system`. Never push. Commit messages end with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.
- Never open a window on the owner's screen without a warning. Use a headless browser.

## Review Focus

1. **The page stays open past midnight.** "Today" must move, also when no commit changed. → Task 8
2. **You have commits to push and commits to pull.** Git refuses this pull, so the tooltip must not promise success. → Task 6
3. **The checked-out commit is older than the loaded 1,000.** No crash, nothing is coloured wrongly, and colour appears once it is loaded. → Task 2
4. **A refresh arrives while a tooltip, menu or ID list is open.** It stays, or closes cleanly. No orphan stays on the screen. → Tasks 6 and 10
5. **A row has many long branch names on an 800 px page.** At least 60 px of the message stays, and nothing overlaps the age. → Task 9

## Files

- `src/git.js` (365 lines): times, branch start, own commits, copy names. Changed.
- `src/own.js`: marks rows and line pieces of the checked-out branch. New, pure.
- `src/copies.js`: also names the hidden copies. Changed.
- `src/panel.js`: remembers the view, loads `tokens.css`. Changed.
- `media/tokens.css`: every shared value and theme. New.
- `media/graph.css`: uses only tokens. Rewritten in parts.
- `media/motion.js`: `show(node, isOpen)`. New.
- `media/tooltip.js`: the one tooltip. New.
- `media/texts.js`: tooltip texts of buttons and menu items. New, no imports.
- `media/toolbar.js`: the top bar and the … menu, moved out of `graph.js`. New.
- `media/place.js`: where each row and heading sits. New, no imports.
- `media/days.js`: day headings. New, no imports.
- `media/labels.js`: which labels and copies a row shows. New, no imports.
- `media/rows.js`, `graph.js`, `details.js`, `diff.js`, `menu.js`, `drag.js`, `keys.js`, `icons.js`, `dom.js`, `resize.js`, `compare.js`: changed.
- `test/preview.js`: shows the real pages in a browser with real Git data. New, not in the package.

---

### Task 1: Ages follow the order of the list

**Files:** Modify `src/git.js` (`LOG_FORMAT`, `parseLog`), `src/copies.js` (`workOf`), `media/details.js`. Test: `test/graph.test.js`.

**Interfaces:**
- Produces: each row has `time` (seconds, when it was added to the branch, `%ct`) and `written` (seconds, `%at`). `getDetails` keeps `time` (written) and `commitTime` (added).

- [ ] **Step 1: Write the failing test**

```js
test('a commit written long ago and rebased today shows when it was added', async (t) => {
  const { repo, g, write } = makeRepo(t);
  write('a', 'a'); g('add', '.'); g('commit', '-qm', 'old work', '--date=1600000000 +0000');
  const [row] = (await git.loadGraph(repo)).rows;
  assert.equal(row.time, Number(g('show', '-s', '--format=%ct')));
  assert.equal(row.written, 1600000000);
});
```

- [ ] **Step 2: Run** `node --test test/graph.test.js`. Expected: FAIL, `row.time` is 1600000000.
- [ ] **Step 3: Implement.** Add `%ct` to `LOG_FORMAT`. `workOf` must use `written`, because copies have the same written time and different added times. The panel shows the age of `commitTime`, and "Written 28 October 2026" (the user's own time zone) when the two are on different days.
- [ ] **Step 4: Run** `node --test test/graph.test.js test/copies.test.js test/fork.test.js`. Expected: PASS.
- [ ] **Step 5: Commit** `Show when a commit was added to the branch`

### Task 2: Know which commits belong to the checked-out branch

**Files:** Create `src/own.js`. Modify `src/git.js` (`findFork`, `revisions`, `loadGraph`). Test: create `test/own.test.js`.

**Interfaces:**
- Produces in `src/git.js`: `branchStart(repo, ref, refs) → Promise<{ fork: string|null, isEmpty: boolean }>`, using the `starts` cache that `revisions` uses. `isEmpty` is true when the ref is not a main branch and its newest commit is on the first-parent line of a main branch.
- Produces in `src/own.js`: `markOwn(rows, { from, until, isEmpty }) → rows`. It returns new rows. Each gets `own: boolean`, and each piece in `up`, `down` and `pass` becomes `[lane, color, own]`.

The line rule (the tests alone do not fix it): walk from `from` by `parents[0]`. For each neighbour pair `a → b` on that walk, own pieces are `a.down` on `a.lane`, `pass` on `a.lane` in every row between them, and `b.up` on `a.lane`. Compare lanes, never colours, because other lines can reuse a colour. Stop when `b` is `until`: its `up` piece is own, its dot is not. If `b` is not loaded, the pieces run to the last row.

In `loadGraph`:
- `from` is the WIP row if there is one, else the HEAD commit.
- If the filter is one other branch or tag, `from` is that ref's commit.
- If the filter has a fork, every row except the fork is own, and so is every piece.
- `isEmpty`: only the HEAD row is own, plus WIP and the line between them.
- If HEAD is a hidden copy, start from the row that stands for it. If it is not loaded, mark nothing.

- [ ] **Step 1: Write the failing tests.** Use a helper `own(graph)` that returns the subjects of rows with `own`.

```js
test('only commits made on the checked-out branch have colour, down to where it began', …
  // main: m1, m2. feature from m1: f1, f2. On feature.
  assert.deepEqual(own(graph), ['f2', 'f1']);
  // m1's up pieces: exactly one is own. m1's down pieces: none is own.
test('on main, its whole line has colour, and merged branches stay grey', …
test('without a checked-out branch, the line below the commit has colour', …      // git checkout --detach
test('a new branch without commits colours only its own commit', …               // own(graph) equals ['m2']
test('unsaved work has the colour of the branch', …                              // first row is WIP and own
test('another branch shown alone has colour', …                                  // filter refs/heads/feature while on main
test('a checked-out commit that is not loaded yet colours nothing', …            // detach at m1, limit 1
```

- [ ] **Step 2: Run** `node --test test/own.test.js`. Expected: FAIL, `own` is undefined and the list is empty. In "not loaded yet", also assert that every row's `own === false`, so that it fails too.
- [ ] **Step 3: Implement** both functions and use them at the end of `loadGraph`.
- [ ] **Step 4: Run** `node --test test/own.test.js test/fork.test.js test/graph.test.js`. Expected: PASS. "main branches and new branches without commits show full history" must pass unchanged.
- [ ] **Step 5: Measure.** Time `loadGraph` with all branches on this repository and on one with 10,000 or more commits, before and after, 5 runs each. The second and later loads must be within 10% of before. The start is cached.
- [ ] **Step 6: Commit** `Find the commits of the checked-out branch`

### Task 3: Names for hidden copies

**Files:** Modify `src/copies.js`, `src/git.js` (`loadGraph`). Test: `test/copies.test.js`.

**Interfaces:**
- Produces: `nameCopies(copies: Map, commits, refs) → Map<sha, branch name>`. `loadGraph` returns `copyNames: { [sha]: name }`, and each entry in `refs` gets `isMain: boolean` (`MAIN_BRANCHES.has(nameOf(ref))`, never for tags).

All commits above a hidden copy are hidden copies too. So walk only from branches whose newest commit is in `copies`, by first parent, while the commit is in `copies`. Local wins over remote, then the shorter distance wins.

- [ ] **Step 1: Write the failing tests**

```js
test('every hidden copy says which branch it is on', async (t) => {
  // Use start(t), then check out main. "two" copies B, "three" copies A and B.
  const names = Object.entries(graph.copies).map(([sha, shown]) => [subjectOf(shown), graph.copyNames[sha]]).sort();
  assert.deepEqual(names, [['A', 'three'], ['B', 'three'], ['B', 'two']]);
});
test('a copy that is only on a remote branch has the remote name', …   // origin/four → 'origin/four'
test('main is known as a main branch, also on the remote', …           // refs with isMain: main, origin/main
test('searching for the ID of a hidden copy finds it', async (t) => {
  const [copy] = Object.keys(graph.copies);
  assert.deepEqual(await git.search(repo, { query: copy.slice(0, 8) }), [copy]);
});
```

The last test protects what works today, so it passes on the old code. The others must fail there. The page then maps the found ID to its row with `shownSha`. Task 10 checks that in the browser.

- [ ] **Step 2: Run** `node --test test/copies.test.js`. Expected: three FAIL, one PASS.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `Name the branches of hidden copies`

### Task 4: Shared values, icons, and a page to look at

**Files:** Create `media/tokens.css`, `test/preview.js`. Modify `media/graph.css`, `media/icons.js`, `src/panel.js` (`pageHtml`), and the text signs in `media/*.js`.

**Interfaces:**
- Produces CSS variables: `--space-1..4`, `--row`, `--row-tall`, `--row-tree`, `--control`, `--corner-s/m/l`, `--text-s`, `--text-l`, `--shadow`, `--open`, `--close`, `--own`, `--grey-line`, `--surface` (floating things), `--line`, `--quiet`, and lane colours for dark and light.
- Produces icons: `compact`, `timeline`, `copy`, `more`, `search`, `close`, `up`, `down`, `chevron`, `check`.
- Produces: `node test/preview.js <repo> [port]`. `/?theme=dark|light|hc|hc-light` shows the graph page. `/compare?theme=…` shows the comparison page. It listens only on 127.0.0.1, uses the same content security policy as `pageHtml`, and answers messages with the real `src/git.js`. `action` messages only answer `done` and change nothing. An environment variable `MEDIA` can point to another `media/` folder, to compare with 0.17.2.

- [ ] **Step 1: Write `test/preview.js`** and take a picture of the current page in 4 themes at 1440 and 800 px. These are the "before" pictures.
- [ ] **Step 2: Write `media/tokens.css`** and link it before `graph.css` in `pageHtml`. `--own` starts from `#7d8bea` (dark) and a darker value for light. In high contrast it is the theme's focus colour, and `--shadow` is `none`.
- [ ] **Step 3: Replace** every own colour, corner, shadow, text size and time in `graph.css` with a token. `grep -nE '#[0-9a-f]{3,8}|[0-9.]+m?s\b' media/graph.css` must print nothing. Theme fallbacks live in `tokens.css`.
- [ ] **Step 4: Replace** ✕, ↑ and ↓ on buttons with icons that keep their `aria-label`. Replace the default arrow of `summary` with the chevron.
- [ ] **Step 5: Check contrast** in the browser with a script, dark and light: text 4.5 or more; `--own`, `--grey-line`, lane colours and control borders 3 or more. Write the numbers in the commit message.
- [ ] **Step 6: Run** `npm test`. Expected: PASS. **Commit** `Use one set of colours, sizes and icons`

### Task 5: Everything that opens also closes with movement

**Files:** Create `media/motion.js`. Modify `media/graph.css`, `graph.js`, `menu.js`, `drag.js`, `keys.js`.

**Interfaces:**
- Produces: `show(node, isOpen)`. It sets `hidden` and `inert`. CSS does the rest.
- Produces: `openMenu(place, items, returnTo)`. `place` is `{ x, y }` or `{ beside: element }`. Items are `'-'`, `{ heading }`, or `{ label, detail?, icon?, checked?, tip?, run }`. One menu node stays in the page and is reused.

The CSS pattern, which is not obvious:

```css
.moves { transition: opacity var(--open), transform var(--open), display var(--open), overlay var(--open); transition-behavior: allow-discrete; }
.moves[hidden], .moves:is(dialog:not([open])) { opacity: 0; transform: var(--from); pointer-events: none; transition-duration: var(--close); }
@starting-style { .moves { opacity: 0; transform: var(--from); } }
```

The global `[hidden] { display: none !important }` stays. A running transition wins over it.

- [ ] **Step 1: Apply it** to the bottom panel, notice, progress bar, "↑ Top", help window with its `::backdrop`, menu and drop panel, with the movements in spec section 7. `--from` is set for each. Reduce motion sets `--open` and `--close` to `0s`.
- [ ] **Step 2: Keep behaviour while closing.** `closeDetails` and `closeMenu` change state and focus at once. The panel keeps its place until it is gone, so the list changes size once. The notice keeps its old text while it fades. The help window closes on a click on its background.
- [ ] **Step 3: Keep the drag alive.** The drop panel stays in the page, hidden. It is still filled and shown in the existing `setTimeout` in `drag.js`.
- [ ] **Step 4: Check in the browser** for each item. After opening, `getAnimations()` is not empty, and the last opacity is 1. After closing, the same, and then `checkVisibility()` is false. Open, close and open within 60 ms leaves one node, fully visible. During closing, a click on a row below selects that row. With reduce motion, no animation runs.
- [ ] **Step 5: Run** `npm test`, then **commit** `Close panels and menus with the same movement as they open`

### Task 6: Tooltips

**Files:** Create `media/tooltip.js`, `media/texts.js`. Modify `media/dom.js` and every file in `media/` that sets `title`. Test: create `test/texts.test.mjs`.

**Interfaces:**
- Produces in `dom.js`: `el(tag, { tip })`. `tip` is an object, or a function that returns one: `{ title?, key?, text?, note?, nodes?, onlyIfCut?, passThrough?, side? }`. It is kept in an exported `WeakMap` named `tips`.
- Produces in `tooltip.js`: `startTooltips()` and `closeTooltip() → boolean` (true when one was open, so Esc stops there).
- Produces in `texts.js`: `buttonTip(name, { waiting, alsoWaiting }) → { title, key, text, note }` and `menuTip(action) → { title, text, note }`, with the texts of spec section 6.

- [ ] **Step 1: Write the failing test**

```js
test('Pull does not promise success when both sides have new commits', () => {
  assert.equal(buttonTip('pull', { waiting: 2, alsoWaiting: 0 }).note, 'Your files are updated.');
  assert.equal(buttonTip('pull', { waiting: 2, alsoWaiting: 3 }).note, 'Git refuses when both sides have new commits. Nothing is lost.');
});
test('Pull and Push leave out a number that is not known', …            // no digit in .text
test('one waiting commit is not called "commits"', …                    // 'Brings the 1 waiting commit into your branch.'
test('every action in the right-click menu says what it does', …        // all names used in menuItems have a non-empty text
```

- [ ] **Step 2: Run** `node --test test/texts.test.mjs`. Expected: FAIL, the module does not exist.
- [ ] **Step 3: Write `texts.js`.** Check each text against its function in `src/actions.js`. Known facts: fetch uses `--all --prune`, pull uses `--ff-only`, push asks first, delete refuses unmerged work, reset asks for Soft, Mixed or Hard.
- [ ] **Step 4: Write `tooltip.js`:** one node with `role="tooltip"`, listeners on the document, and the behaviour in spec section 6. `aria-describedby` points to it while it is open. Commit rows use `passThrough`: the pointer goes through, and the next row waits 400 ms again. If the item is replaced during a redraw, find it again by its `id`. If it is gone, close.
- [ ] **Step 5: Replace** every `title` in `media/`. `grep -nE "\btitle:|\.title\b" media/*.js` may print only lines for tooltips. `folderKey` in `compare.js` reads the summary's `title` today, so move it to `data-name`.
- [ ] **Step 6: Check in the browser:** a cut-off file name has a tooltip and a name that fits has none; all 4 page corners keep it inside; it never covers its item; Tab to a button opens it; the first Esc closes only the tooltip; a click through a commit tooltip selects the row below; a refresh (post a `changed` message) while it is open leaves no orphan.
- [ ] **Step 7: Run** `npm test`, then **commit** `Explain every button and every cut-off text`

### Task 7: The new top bar

**Files:** Create `media/toolbar.js`. Modify `media/graph.js`, `graph.css`, `keys.js`.

**Interfaces:**
- Consumes: `openMenu`, `buttonTip`, `icon`.
- Produces: `toolbar({ on… }) → { node, update({ repos, repoCount, filter, graph, track, hideMerges, look }), setGitBusy(name, isBusy), searchBox, setMatches(text, hasAny) }`. `look` is `'compact' | 'timeline'`. The view button itself comes in Task 9.

- [ ] **Step 1: Move** the pickers, buttons, search box and their labels from `graph.js` into `toolbar.js`, in the order of spec section 1. State and messages to the host stay in `graph.js`.
- [ ] **Step 2: Add the … menu** with ticks (`role="menuitemcheckbox"`), and the dot and tooltip when merges are hidden.
- [ ] **Step 3: Keep every shortcut.** `m`, `h` and `r` call the actions directly, not a button that may be hidden. `h` and `r` still do nothing when they do not apply.
- [ ] **Step 4: Check in the browser** at 1440, 900 and 800 px: names go at 900 px, nothing overlaps with 2 repositories and a 60-letter branch name, and each key in the help window works.
- [ ] **Step 5: Run** `npm test`, then **commit** `Name the buttons in the top bar and move the rest into one menu`

### Task 8: Place rows, with or without day headings

**Files:** Create `media/place.js`, `media/days.js`. Modify `media/graph.js`. Test: create `test/days.test.mjs`, `test/place.test.mjs`. Load the modules as in `test/files.test.mjs`.

**Interfaces:**
- Produces in `days.js`: `dayHeadings(rows, now: Date) → (string|null)[]`, one for each row. A row without a time is "Today".
- Produces in `place.js`: `place(headings: (string|null)[]|null, count, rowHeight, headingHeight) → { height, top(index), indexAt(y) }`. `top` is the row's top, below its heading. `indexAt` uses a binary search. A `y` on a heading gives the row under it.

- [ ] **Step 1: Write the failing tests** (set `process.env.TZ` in the test)

```js
test('commits are grouped by day, with one heading for each day', …
  // now: Monday 2026-12-28 12:00. Rows: WIP, today, yesterday, Saturday, 22 December, 21 December, 12 December
  // → ['Today', null, 'Yesterday', 'Saturday', 'Tuesday', '21 December 2026', '12 December 2026']
test('a commit newer than the one above it does not repeat a heading', …
  // today, two days ago, yesterday, three days ago → ['Today', 'Saturday', null, 'Friday']
test('the day is the day where you are', …            // the same second is 'Today' in Asia/Kolkata and 'Yesterday' in America/New_York
test('after midnight, today becomes yesterday', …      // same rows, now + 1 day
test('a click finds the right commit in a list with headings', …  // indexAt(top(i)) === i for all i, also with 200,000 rows
test('without headings, rows follow each other directly', …       // top(3) === 84 with 28 px rows
```

For "where you are": pass the same instant for the commit, and as `now` a moment that is the same calendar day in Kolkata and the next calendar day in New York.

- [ ] **Step 2: Run** `node --test test/days.test.mjs test/place.test.mjs`. Expected: FAIL, the modules do not exist.
- [ ] **Step 3: Implement both.** Use `Intl.DateTimeFormat('en-GB')` for names. Count days by calendar date, not by 24 hours, because of clock changes.
- [ ] **Step 4: Use `place`** in `graph.js` for everything that uses `ROW_HEIGHT` today: canvas height, `draw`, `scrollToRow`, Page Up and Down, the keyboard menu position. Compact passes `null` headings, so the page looks the same as before this task.
- [ ] **Step 5: Work out the headings again** on every `graph` and `same` message, and when the day changes while the page is visible.
- [ ] **Step 6: Run** the two test files, then `npm test`. Expected: PASS. **Commit** `Place rows with or without day headings`

### Task 9: Compact and Timeline

**Files:** Create `media/labels.js`. Modify `media/rows.js`, `graph.js`, `toolbar.js`, `graph.css`, `src/panel.js`. Test: create `test/labels.test.mjs`.

**Interfaces:**
- Consumes: `row.own`, pieces with `own`, `copyNames`, `refs[].isMain`, `place`, `dayHeadings`, `toolbar.update({ look })`.
- Produces in `labels.js` (no imports): `labelsOf(refs) → refs` to show on the row, and `copiesOf(shownSha, copies, copyNames) → [{ sha, name }]`, the shown commit not included.
- Produces: `renderRow(row, index, view)` for both views. `view` gets `look`, `headings` and `copiesBySha`.
- Produces message `{ type: 'look', mode }`. `panel.js` keeps it in `globalState` under `look`, default `'compact'`, and sends it with each `graph`. Any other value is saved as `'compact'`.

- [ ] **Step 1: Write the failing tests**

```js
test('branches on hidden copies leave the row, but main and your branch stay', …
  // refs: main (isCopy, isMain), three (current, isCopy), two (isCopy), v1 (tag, isCopy), fix → ['main', 'three', 'fix']
test('a row knows every other commit with the same work', …
```

- [ ] **Step 2: Run** `node --test test/labels.test.mjs`. Expected: FAIL. **Implement.** Run again. Expected: PASS.
- [ ] **Step 3: Draw Compact** (spec section 2). Remove the head row and the Changes and Commit columns. The graph pieces take the row height as a parameter.
- [ ] **Step 4: Draw Timeline** with headings (`aria-hidden="true"`), and add the view button and the key `v`. After a change, keep the selected commit in sight, or else the first commit on the screen.
- [ ] **Step 5: Colour** by `own` (spec section 3). Pointing at a grey commit sets one attribute on the canvas and one rule in CSS for its colour number. It does not call `draw`.
- [ ] **Step 6: Add the `+N` mark and the commit tooltip** (spec sections 4 and 6), with "and 4 more" after 3, "Written …" when the days differ, and the merge text.
- [ ] **Step 7: Check in the browser** in both views and 4 themes, against pictures 6, 7 and 8. Also at 800 px with a row that has 6 long labels: the message keeps 60 px or more and does not overlap the age. Also: search, next match, jump to a parent that is not loaded, compare two commits with Cmd-click, drag a commit, and stash rows.
- [ ] **Step 8: Run** `npm test`, then **commit** `Add the Compact and Timeline views`

### Task 10: Commit IDs in the bottom panel

**Files:** Modify `media/details.js`, `graph.js`, `graph.css`.

**Interfaces:** Consumes `openMenu({ beside })`, `copiesOf`. `renderDetails` gets `copies: [{ sha, name }]` and `name`, the branch name of the shown commit if a label gives one.

- [ ] **Step 1: Build the title** of spec section 5: "Commit", the ID button, `+N copies`, the file count, Close. Remove "Copy ID". Comparison and uncommitted titles stay.
- [ ] **Step 2: Build the list** with `openMenu`: a heading "Same work, stored as 3 commits", then one item for each ID with its branch and a copy icon. An item copies the full ID. The list opens above the button and does not cover it. With 40 copies, it scrolls.
- [ ] **Step 3: Set file rows to 22 px** with the same rule as the comparison. Remove the old double rule.
- [ ] **Step 4: Check in the browser** against picture 9. Search for the ID of a hidden copy and press Enter: the row that stands for it is selected. The copied text is the full ID. A refresh while the list is open leaves no orphan. The panel title is right in the "Loading files…" state too.
- [ ] **Step 5: Run** `npm test`, then **commit** `Show every commit ID in the bottom panel`

### Task 11: The other screens

**Files:** Modify `media/compare.js`, `drag.js`, `keys.js`, `diff.js`, `graph.css`.

- [ ] **Step 1: Folder comparison:** tokens, chevrons, tooltips and menu movement. All rows are still exactly 22 px.
- [ ] **Step 2: Drop panel, help window, first load, empty and error states:** new style, same words. Add `v` to the help.
- [ ] **Step 3: Check in the browser** in 4 themes at 1440 and 800 px, with the keyboard only: the focus ring is visible on every stop, and focus returns to where it was after each close.
- [ ] **Step 4: Run** `npm test`, then **commit** `Bring the other screens into the same style`

### Task 12: Prove it and prepare 1.0.0

**Files:** Modify `README.md`, `CHANGELOG.md`, `package.json`, `docs/*.gif`.

- [ ] **Step 1: Measure scrolling.** Make a repository with 10,000 commits and 20 branches in a temporary folder. With `test/preview.js` and `MEDIA` pointing to 0.17.2 and then to the new code, scroll the whole list in steps with `requestAnimationFrame`. Compare the middle and the 95th-percentile frame time in both views, 3 runs each. The new code must not be more than 10% slower. Do the same while holding Arrow Down.
- [ ] **Step 2: Go through spec section 11** line by line and write down what was checked and what was not.
- [ ] **Step 3: Update the README** (the two views, tooltips, colour, `+N`, `v`) and `CHANGELOG.md`. The first line of 1.0.0 is the message users see after the update: "**Two calmer views:** Compact shows more commits, and Timeline groups them by day." Set the version to 1.0.0.
- [ ] **Step 4: Record new GIFs** for details, branches, cherry-pick (with its confirmation) and compare. Warn the owner before any window opens.
- [ ] **Step 5: Run** `npm test` and `npx --yes @vscode/vsce package`. Expected: PASS, and `npx --yes @vscode/vsce ls` lists no file from `docs/` or `test/`.
- [ ] **Step 6: Commit** `Prepare 1.0.0`. Then ask the owner to try the package in Cursor. Do not push or publish.
