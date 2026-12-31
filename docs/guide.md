# My Commit Graph: the full guide

See your Git history as a graph inside the editor. Everything runs on your computer with your own Git. No account is needed.

![Compact and Timeline views](views.gif)

## Open it

Click **Graph** in the bottom bar, or run **Open My Commit Graph** from the Command Palette.

## What you can do

![Click a commit, then a file, to see its changes](details.gif)

- **See the graph:** branches, merges, tags, stashes and uncommitted changes.
- **Choose a view:** Compact has one line for each commit. Timeline groups them by day, with two lines each. The button in the top bar, or `v`, changes the view.
- **Find your branch at once:** only the line of the branch you are on has color. Labels of other branches have a soft color of their own. Point at a grey line to follow it, or click one of its commits to keep it colored.
- **Not sure what something does?** Rest the mouse on it. Every button says what it does and what stays the same, and every commit shows its message, branch, ID and size.
- **Read a commit:** click it to see the message, the changed files and the changes of the first file at the bottom. Click another file to see its changes. Click the commit again to close the panel. Right-click a file to open its changes, or the file itself, in an editor tab. Click the commit ID to copy it. Drag the top edge to resize. The button beside the close button switches between a list and folders.
- **Compare two commits:** click one, then Cmd+click (Ctrl+click on Windows and Linux) another, and choose **Compare These Two**.
- **Run Git actions:** right-click a commit to check out, branch, tag, merge, rebase, cherry-pick, revert, delete or reset.

## See what each action did

After an action in the graph, you see it happen.

| Pull | Push |
| --- | --- |
| ![The commits that wait fill one after the other, and spark](move-pull.gif) | ![An arrow climbs to each commit, which gets a check mark](move-push.gif) |
| **Cherry-pick** | **Revert** |
| ![An arrow goes from the commit to its copy, and the message is typed](move-cherry-pick.gif) | ![The changed lines go from the old commit to the new one, and turn around](move-revert.gif) |
| **Delete** | **Delete, Keep Changes** |
| ![The message goes away letter by letter, and the gap closes](move-delete.gif) | ![The files of the commit go up into your uncommitted changes](move-soft-delete.gif) |

- **Commits to pull** are dashed, in the color of your branch. Click **↓ 2 to pull** to get all of them, or right-click one and choose **Pull Up to Here** to get that one and the older ones.
- **Delete Commit…** takes a commit out of the branch you are on. When it is also on the remote, you choose where:
  - **From main and origin/main:** it is gone for everyone. Nothing happens when somebody pushed in the meantime, or when the remote refuses.
  - **From main only:** it stays on the remote, and shows as **1 to pull**.
  - **Revert instead:** the safe choice for a team. It keeps the commit and adds one that undoes it.
- **Delete Commit from release/1.0…** does the same for the newest commit of another branch, such as one you just cherry-picked. You stay on your branch, and your files do not change.
- **Delete, Keep Changes** takes a commit out of your branch and leaves its changes in your files, as uncommitted changes. Undo brings the commit back.

## Sidebar

Click the graph icon in the activity bar. Rest the mouse on the list to see its buttons. They choose what the list shows, and the blue one is open now. The **…** menu has fetch, pull and push. With several repositories, each one has its own row. The green one is open in the graph. Fetch, pull and push in the **…** menu work on that one, and right-clicking a repository does the same for any other. The gear beside **Repositories** chooses which ones show. Right-click a row for its actions.

- **Commits:** the current branch, and whether it has commits to pull or push. Open a commit to see its files.
- **Branches:** newest work first, in folders such as `fix/`. `↓9` means 9 commits to pull, `↑2` means 2 to push. Orange has commits to pull, green has work to push, and grey was deleted on the remote. Click a branch to open its commits. Point at it to fetch, pull or push only that branch, to show it in the graph, or to check it out.
- **Remotes:** every branch on each remote.
- **Stashes:** open one to see its files. Apply or delete it from its row.
- **Tags:** newest first.
- **Worktrees:** which ones have changes or a missing folder. Open one in a new window.
- **Contributors:** people with commits on the current branch, and their commits.

## Cherry-pick by dragging

![Drag a commit onto a branch](cherry-pick.gif)

- **In the graph:** drag a commit. A list of your branches appears, with the ones that are only on the remote. Drop the commit on one, then confirm.
- **To find a branch by name, or to take several commits:** Cmd+click them (Ctrl+click on Windows and Linux), or drop them in the tray. `p` adds the chosen one. **Shift+click** another commit to add all in between. They follow your pointer. Type a part of the name and press Enter, or click a branch in the tray or in the graph. Then confirm.
- **When there are conflicts:** a bar over the graph lists the files. Click one to open and fix it, or to choose whether to keep a file that one side deleted. Save them, then click **Finish Cherry-Pick**.
- **In the sidebar:** drag a commit onto a branch in **Branches**, then confirm.

You stay on your own branch, and your files do not change unless you drop on the branch you are on. Nothing is pushed. A message offers **Undo**. If the commit conflicts, nothing changes and you can choose to go and fix it.

## Line blame

![Who changed this line, and why](line-blame.gif)

Put the cursor on a line to see who last changed it, when, and why. Rest the mouse on the grey text for the full message, what changed in that line, and links to the commit and its changes.

Run **Turn Line Blame On or Off** from the Command Palette to hide it.

## Git menu

Right-click a file, a folder or an open editor and choose **Git** to compare, show the graph, fetch, pull, push or stash. It works on the repository of what you clicked. Push asks first.

## Compare

![Compare a folder with a branch](compare.gif)

- **A branch:** open a branch and then **Compare with origin/stage**. It lists the commits on each side and the changed files. The pencil on that row changes the branch to compare with.
- **Any two branches:** right-click a branch and choose **Compare with Current Branch** or **Compare with Branch…**.
- **Any file or folder:** right-click it and choose **Git > Compare with Branch…**, then type to find the branch. The one you used last comes first.
  - A file opens with the branch's version on the left and yours on the right. You can edit your side.
  - A folder lists the files that differ in the My Commit Graph tab. Click one to see its changes. New files are green and deleted ones are red. The buttons above the list refresh it, change the branch, open all changes in one tab, or close the list.

## Top bar

- **Branch list:** choose all branches, the current branch, or one branch or tag. Type to find it.
- **Compact or Timeline:** change the view. The editor remembers your choice.
- **Top:** select the newest commit. It appears at the bottom right after you scroll down.
- **Fetch, Pull, Push:** The number beside Pull or Push is how many commits are waiting. Pull only fast-forwards. Push asks first.
- **… menu:**
  - **My branch commits** shows only the commits made since the current branch was created. Choose it again to show all branches.
  - **Hide merges** hides merge commits. It appears while a single branch with a known start is shown. A dot on the menu reminds you that it is on.
  - **Choose repositories** ticks the ones you work on. Only those show, and the graph opens with the last one you used. Tick none to show all.
  - **Keyboard shortcuts** lists every key.

## Keyboard shortcuts

Cmd+Alt+G (Ctrl+Alt+G on Windows and Linux) opens the graph. Inside the graph, press `?` to see all keys:

`v` Compact or Timeline, `m` my branch commits, `h` hide merges, `t` top, `/` search, `n` and `N` next and previous match, `b` choose a branch, `r` choose repositories, `f` fetch, `l` files as list or tree, `c` copy the commit ID.

Pull and Push have no shortcut on purpose.

## Search

- `login error` finds text in commit messages. A commit ID also works.
- `author:ann` finds commits by a person.
- `file:app.js` finds commits that changed a file.
- `change:getUser` finds commits that added or removed that code.

Press Enter for the next match and Shift+Enter for the previous one.

## Good to know

- The branch you are on is the first line. Other branches grow out of it.
- A cherry-pick stores a copy of a commit. When a branch holds only copies, with the same files, it shares the line of the originals. The row then says `+1`, `+2` and so on. Its tooltip and the bottom panel list the ID and branch of each copy.
- Git does not always record where a branch started. The graph then uses the nearest commit shared with a main branch, such as `stage` or `main`.
- Ages and days say when a commit was added to the branch. A rebase or a cherry-pick keeps the day the work was written, and the tooltip says it when the two differ.
- Movement follows the editor's **Reduce Motion** setting, which follows your computer until you change it.
- Main branches, and new branches without commits, show their full history.
- The extension stays off in folders you do not trust.
