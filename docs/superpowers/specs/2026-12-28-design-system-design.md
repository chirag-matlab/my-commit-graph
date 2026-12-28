# My Commit Graph: new look and design system

Branch: `design-system`. Starts from 0.17.2.

Items marked **(my call)** were not asked for by the owner. They can be changed without breaking the rest.

## Why

The owner uses the extension every day, and others install it from the store. Two things feel wrong today:

1. Panels and windows appear and disappear with no movement.
2. The screen shows too much at once. Icons have no names, text is cut off, and a new user can be afraid to press a button.

**Success:** a new user opens the graph, understands what they see, and knows what each button does before they press it. A daily user is as fast as before.

## Goals

- Everything that animates open also animates closed.
- Every button, and every text that is cut off or hard to understand, has a tooltip.
- Two views of the same commits: **Compact** and **Timeline**.
- Only the checked-out branch has colour.
- The commit ID is in the tooltip and in the panel. Rows that stand for several commits give all their IDs without adding clutter.
- One set of colours, sizes, spacing, corners, shadows and timings, used everywhere.

## Not in this work

- New Git actions, or changes to what an action does.
- Parts that VS Code draws: confirmation windows, sidebar trees, the opened list of a `<select>`, line blame, the status bar.
- A layout or theme editor. The design follows the user's VS Code or Cursor theme.
- New libraries or a build step.

## It fails if

- Scrolling, or moving with the arrow keys, feels slower than in 0.17.2.
- The row gets fuller to make room for something new.
- An action or a shortcut from 0.17.2 is lost.

## Pictures

The owner approved these four. They use made-up data and a dark theme. Where a picture and this text differ, the text wins.

![Compact view](images/6-your-mix-compact.png)
![Timeline view](images/7-your-mix-timeline.png)
![Tooltip of a row that stands for three commits](images/8-same-work-tooltip.png)
![The list of IDs after a click](images/9-same-work-clicked.png)

Known differences:
- The black strip with the design's name is not part of the product.
- Short IDs keep today's 8 characters. The pictures show 7.
- The checked-out branch keeps the first line on the left, as today. The pictures show it second.
- The list of IDs must not cover its button.

## 1. Top bar

From left to right, the same in both views:

1. Repository picker. Only when two or more repositories are shown, as today.
2. Branch picker. Keep the native `<select>` and its current options.
3. View button: **Compact** or **Timeline**.
4. Search, with the match count and previous/next buttons, as today.
5. **Fetch**, **Pull**, **Push**, each with icon and name. The number of waiting commits stays, orange for pull and green for push.
6. The **…** button.

The **…** menu has, in this order:
- **My branch commits**, with a tick when on
- **Hide merges**, with a tick when on. Only when it works today: a branch start is known.
- **Choose repositories…**. Only when the workspace has two or more, as today.
- **Keyboard shortcuts**

When Hide merges is on, the … button shows a small dot, and its tooltip says "Merge commits are hidden". A hidden filter must never surprise the user. **(my call)** My branch commits needs no dot, because the branch picker already shows "Current: …".

When the page is 900 px wide or less, the view button, Fetch, Pull and Push show only their icon and number. Their tooltips stay.

## 2. The two views

One button changes the view, like the list/tree button. It shows the name and icon of the current view. A click changes to the other. The choice is remembered for all projects, in the same way as `filesAs`. A new user, and a user who updates, starts in Compact. The key `v` does the same as the button **(my call)**.

After a change of view, the selected commit stays in sight. With no selected commit, the first commit on screen stays the first. The bottom panel does not change.

### Compact

- 28 px rows, one line each.
- Graph, labels, message, `+N` (section 4), avatar and name, age.
- There are no "Changes" and "Commit" columns, and no column titles. That information is in the tooltip.
- At 900 px or less, the name goes and the avatar stays.

### Timeline

- 48 px rows, two lines each. Line 1: message, labels, `+N`. Line 2 in quiet text: name, age.
- A 28 px avatar before the text. Lines added and removed at the right end. A zero is not shown. Merge commits show no numbers, because `getStats` does not count them today and counting would slow down scrolling. The picture differs. **(my call)**
- Uncommitted changes: a dashed empty circle in place of the avatar, and "Only on your computer" on line 2.
- At 900 px or less, the added and removed numbers go.

Commits are grouped under 28 px day headings: "Today", "Yesterday", then the weekday for the rest of the last 7 days, then the full date ("12 December 2026"). Days use the user's own time zone and the time shown in the row (see "Which time"). Uncommitted changes belong to "Today". The headings cover the graph lines, as in the picture. Headings scroll with the list.

**Which time (approved by the owner):** Git keeps two times: when the work was written, and when the commit was added to the branch. A rebase or cherry-pick changes only the second. The list is ordered by the second, but today's age shows the first. The age in both views and the day headings use the second time, so they always agree with the order. When the two are on different days, the tooltip and the bottom panel also say "Written 28 October 2026". The rule that joins copies keeps using the written time.

**Dates out of order:** a computer with a wrong clock can still make a commit newer than the one above it. A new heading starts only when a commit's day is older than the current heading. A newer commit stays under the current heading, and its age still tells the truth. So no heading appears twice. **(my call)**

Only rows on screen exist in the page, as today. This must also work with headings and with 200,000 rows. Everything that uses the row height must know both views: scrolling to a commit, Page Up and Page Down, the keyboard position of the menu, loading more, and the "↑ Top" button. Arrow keys skip headings, and screen readers do not read headings as commits.

## 3. Colour of the checked-out branch

**Has colour:** the commits of the checked-out branch, from its newest commit down to the point where it was created. The uncommitted changes on top belong to it. The line down to the start commit has colour. The start commit itself does not.

"Where it was created" is what `findFork` in `src/git.js` already finds. The rule follows first parents only.

**Is grey:** every other dot, line and label. The message text is quiet too. Avatars and the added/removed numbers keep their colours.

Special cases:
- **On a main branch, with no start found, or with no branch checked out:** the whole first-parent line from the checked-out commit down has colour.
- **The branch picker shows one other branch:** that branch's commits have colour, because an all-grey screen looks switched off. **(my call)**
- **The checked-out branch has no commits of its own:** its label has colour, and so does the dot of the checked-out commit. This is the case when its newest commit is on the first-parent line of a main branch: a new branch, or one already merged by fast-forward. `findFork` returns `null` here and also when no start is found, so the two cases must be told apart. "My branch commits" must keep working as today.
- **Remote label of the checked-out branch** (for example `origin/feature`): has colour, but no filled background.

**Pointing at a grey commit** gives its line one of today's 8 lane colours until the pointer leaves. This helps to follow one line among many. It must not redraw all rows. **(my call)**

Colour is never the only sign. The checked-out branch also has the ring around its newest commit and the filled label.

## 4. One row that stands for several commits

`src/copies.js` already joins commits with the same author, time, subject and files. That rule does not change. A row that stands for N other commits:

- **Row:** a small quiet `+N` after the message. Nothing else is added.
- **Labels:** branches and tags on the hidden copies no longer add a dashed label to the row. They are in the tooltip and the list. Two exceptions always keep their label: the checked-out branch, and a main branch (`MAIN_BRANCHES`). Without this, `main` could disappear from the screen. **(my call)**
- **Tooltip:** "Same work, stored as 3 commits", then each ID with its branch name. The shown commit is first. With more than 3, it shows 3 and then "and 4 more".
- **Panel:** the ID of the shown commit, then a button **+2 copies**. The button opens a list of all the IDs with branch names. Each has a copy button that copies the full ID. A long list scrolls.
- **Branch name of a copy:** the branch whose first-parent line holds that copy. If there are several, the one whose newest commit is nearest. Local before remote. If none is loaded, the ID stands alone. The host works this out, because the page does not get the hidden commits.

What must keep working:
- Searching for the ID of a hidden copy finds the row that stands for it. From reading the code this works today. It needs a test.
- The right-click menu still offers check out, merge and delete for the branches on hidden copies.
- The panel that opens while dragging still lists every branch.
- "Copy Commit ID" and the `c` key copy the shown commit's ID.
- "My branch commits" never joins copies, so it never shows `+N`.

## 5. Bottom panel

Same parts and place as today: message, files, changes. The user can still change its height.

- Title for a commit: **Commit**, a button with the short ID and a copy icon, the `+N copies` button when needed, "4 files changed", and Close at the right.
- A click on the ID copies the full ID, and the notice "Copied." shows, as today. The separate "Copy ID" button goes.
- Titles for a comparison and for uncommitted changes stay as today.
- The committer and parent lines stay as today.
- File rows are 22 px, the same as in the folder comparison. **(my call)**

## 6. Tooltips

All tooltips in our pages are drawn by us, with one shared component. They replace the browser's `title` there. This covers the graph and the folder comparison.

**What gets one**
- Every button and every item in the … menu and the right-click menu.
- Every commit row, always.
- Every label.
- Any text that is cut off: file names, folders, branch names. Text that fits gets none.
- Ages, with the full date. File letters (M, A, D, R, C, T, U), with the word.

**What it says**
- Buttons: a bold name with the shortcut key, then one sentence about what it does. If it changes something, one quiet line says what stays the same or what happens first.
- Commits: full subject, name and full date, commit ID (or the list in section 4), files and lines changed. The numbers can arrive a moment later. A merge says "Merge commit. Click to see its files." and has no numbers.
- Labels: full name, kind, and how far it is ahead or behind.

Texts for the buttons that matter most:

- **Fetch** (f): "Looks for new commits on the remote." / "Your files and your own branches do not change."
- **Pull**: "Brings the 2 waiting commits into your branch." / "Your files are updated." When there are also commits to push, the quiet line is "Git refuses when both sides have new commits. Nothing is lost." (`src/actions.js` pulls with `--ff-only`.)
- **Push**: "Sends your 3 commits to the remote, so your team can see them." / "You confirm first. Your files do not change."
- **Compact** (v): "One line for each commit, so more fit on the screen." / "Click to change to Timeline."
- **Timeline** (v): "Commits are grouped by day, with two lines for each one." / "Click to change to Compact."
- **My branch commits** (m): "Shows only the commits made since this branch was created."
- **Hide merges** (h): "Hides the commits that only join two branches." / "Nothing is deleted."
- **Cherry-pick**: "Adds a copy of this commit to another branch." / "You confirm first. Nothing is pushed."
- **Revert**: "Adds a new commit that undoes this one." / "The old commit stays in the history."
- **Rebase**: "Moves your branch's commits on top of this one. Their IDs change."
- **Reset**: "Moves your branch back to this commit. Newer commits leave the branch."

With no waiting commits, or with no known number, Pull and Push leave the number out. The builder writes the other texts in the same style, and must check each one against what `src/actions.js` really does. If a line above is not true for an action, correct the line.

**How it behaves**
- Opens 400 ms after the pointer stops on the item. If one was just open, the next opens at once.
- Opens at once when a button gets the keyboard focus. Commits are the exception: with the arrow keys, the bottom panel already shows everything.
- Closes on pointer leave, click, scroll, Esc, right-click and drag. Esc closes only the tooltip first.
- **Commit rows are different:** the pointer passes through their tooltip, so it never blocks the rows below. Moving to another row closes it, and the next one waits 400 ms again. IDs are copied from the bottom panel. **(my call)**
- For everything else, the pointer can move onto the tooltip without closing it.
- It goes below the item, or above when there is no room. It never leaves the page and never covers its own item. Widest 380 px.
- Screen readers get the text. Icon-only buttons keep their spoken name.

## 7. Movement

- Opening takes 150 ms and closing takes 100 ms. Closing is the opening in reverse.
- The user can click and type at once while something closes. A closing element takes no clicks and no focus.
- If it opens again while it closes, it turns around from where it is. Nothing flashes, and no second copy appears.
- With "reduce motion" on in the system, everything appears and disappears at once.

What moves, and how:
- **Bottom panel:** slides up and fades in. The commit list must not redraw on each frame, and the chosen commit stays in sight.
- **Keyboard help:** fades and grows a little (from 97%). The dark background fades too.
- **Right-click menu, … menu, list of IDs:** fade, and move 4 px from the side they open from.
- **Panel while dragging:** slides in from the right. Its first appearance must not cancel the drag. See the comment in `media/drag.js`.
- **Notices, tooltips, "↑ Top", progress bar:** fade only.
- **Folders in file trees:** open and close at once, as VS Code's own trees do. **(my call)**

Commit rows never move, also when the view changes.

## 8. The shared values

All of them are CSS variables in one place. No other rule in the stylesheets has a colour, size of text, corner, shadow or time of its own.

- **Space:** 4, 8, 12, 16 px.
- **Heights:** 22 px file and tree rows. 28 px controls, Compact rows, headings, menu items. 48 px Timeline rows. 38 px panel title. 36 px drop targets, because they are aimed at while dragging.
- **Text:** the editor's own size, 0.92 of it for quiet details, 1.1 of it for titles. Weights 400 and 600.
- **Corners:** 4 px rows, 6 px controls, 8 px floating things, full round for labels and avatars.
- **Shadow:** one, for everything that floats.
- **Times:** 150 ms open, 100 ms close, 400 ms tooltip delay.
- **Icons:** the current 16 × 16 line drawings, 1.4 px lines. New ones in the same style: compact, timeline, copy, more, search, close, chevron. Text signs such as ✕, ↑ and ↓ on buttons become icons. The arrow of file folders becomes a chevron, as in VS Code.

**Colours** come from the VS Code theme wherever it has one, with a fallback. Our own colours are the checked-out branch and the 8 lane colours. Each needs one value for dark and one for light themes. VS Code marks the page body with the kind of theme.

**Contrast:** text 4.5 to 1, and lines, dots and borders that carry meaning 3 to 1, on dark and light. Grey commits are quiet, not faint. In high-contrast themes, use the theme's own border and focus colours, and no shadow.

The focus ring stays visible on everything the keyboard can reach.

## 9. Other screens

- **Right-click menu:** same items and order as today, in the new style, with tooltips at the side.
- **Keyboard help:** same content plus `v`. Clicking the dark background also closes it.
- **Panel while dragging:** new style, same behaviour.
- **Folder comparison:** same layout and 22 px rows. It gets the shared values, icons, tooltips and menu movement.
- **Loading, empty and error states:** same words, new style. An error keeps showing until the next notice, as today.

## 10. Limits

- Plain JavaScript and CSS. No dependency and no build step. `src/` runs on Node 20.
- VS Code 1.90 and newer. A browser feature used here must exist in the browser inside 1.90, or have a fallback that works.
- The strict content security policy stays. Text is set as text, never as HTML.
- Never change repository data to draw the page.
- The owner's test rule: test what the user sees, name tests after that, and run each new test on the old code, where it must fail for the real reason.
- Keep source files under 800 lines. `media/graph.js` has 565 today.

## 11. Done when

- `npm test` passes, with new tests for: day groups (also a rebased old commit, dates out of order and time zones), which commits have colour (also main, no branch, no start found, no commits of its own), branch names of hidden copies, `main` keeping its label, and finding a hidden copy by its ID.
- Checked in a real browser page, in dark, light and high contrast, at 1440 px and 800 px: both views, all tooltips, every open and close, quick open-close-open, reduce motion, keyboard only.
- Scrolling 10,000 or more commits is as smooth as 0.17.2, measured on the same repository in both views.
- Every shortcut and action from 0.17.2 still works.
- The README text and `CHANGELOG.md` describe the new look. New GIFs replace the old ones before release.
- The version becomes 1.0.0. Publishing and pushing wait for the owner.

## Left to the builder

File structure, how rows of two heights are placed, how closing is animated, which part of the colour rule runs in `src/` or `media/`, exact colour values within the contrast rule, and the order of the work.
