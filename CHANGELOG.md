# Changelog

## 1.1.1

- **Code looks like your code:** the changes in the bottom panel use the colors of your editor's theme.
- **Errors in plain words:** when Git stops, a message says what happened, which files it is about, and often has a button that solves it. For example, **Stash, Pull and Restore** pulls and then brings your changes back.
- **You see when it worked:** every action ends with a green message, such as "Pulled 8 commits". Messages float over the list, so nothing moves when they open or close.

## 1.1.0

- **Less flat:** the graph has its own column, a little darker than the messages.
- **Real work first:** commits are bright, and merge commits are smaller and quieter.
- The labels of other branches have a soft color. Their lines stay grey, so your branch still stands out.

## 1.0.2

- The **Top** button has space around its text again.
- On Windows, the sidebar knows which worktree is open.

## 1.0.1

- **No commit is cut off:** when a repository has many branches side by side, the graph now scrolls sideways. Point at a commit, and the graph moves to show its dot.
- **More room for messages:** the graph is only as wide as the commits on screen need.

## 1.0.0

- **Two calmer views:** Compact shows more commits, and Timeline groups them by day. One button in the top bar, or `v`, changes between them.
- **Your branch stands out:** only the branch you are on has color. Point at a grey line to follow it, or click one of its commits to keep it colored.
- **Every button explains itself:** rest the mouse on it to read what it does and what stays the same. Text that does not fit has a tooltip too.
- The tooltip of a commit has its message, its branch, its ID and its size. A branch that was merged and deleted is named too. Click a commit, then its ID, to copy the full ID.
- Clicking a commit opens the changes of its first file right away, and clicking it again closes the panel.
- Code in the changes has colors, and its line numbers are easy to read.
- A comparison in the sidebar has colors: green for your commits, orange for theirs, and grey when there is nothing.
- When a cherry-pick stored the same work several times, the row says `+2`. Its tooltip and the bottom panel list every ID and branch.
- The branch and repository lists have a search box and a fixed height.
- Everything that opens with a movement also closes with one, and changing the view, the commit or the file moves too. The editor's **Reduce Motion** setting turns this off.
- My Branch Commits, Hide Merges and Choose Repositories are now in the **…** menu. Their keys are the same.
- New icon, in the Marketplace, the sidebar, the bottom bar and the buttons that open the graph.
- A commit's age now says when it was added to the branch, so it matches the order of the list. After a rebase, the tooltip also says when the work was written.

![Compact and Timeline views](docs/views.gif)

## 0.17.2

- Cherry-picking onto any branch now asks you to confirm first, also when you drag a commit.

## 0.17.1

- The rows of a folder comparison are as compact as the Repositories list.

## 0.17.0

- **Compare any file or folder with any branch:** right-click it and choose Git > Compare with Branch.
- Type to find the branch. The one you used last comes first.
- A folder lists the files that differ in the My Commit Graph tab, with added lines in green and removed lines in red. Open them one by one, or all in one tab.
- **One Git menu for files and folders:** compare, show the graph, fetch, pull, push or stash. It works on the repository of what you clicked.
- New files are green and deleted files are red in every file list.
- One button switches a file list between a list and folders.

![Compare a folder with a branch from the Git menu](docs/compare.gif)

## 0.15.0

- See what is new in each version here. After an update with new features, a short message tells you once.
- The extension's page now has short recordings of the main features.

## 0.14.0

- **Commit details open at the bottom**, with the message, the files and the changes side by side. Drag the top edge to resize.
- Click a file to see its changes right there.
- Right-click a file to open its changes, or the file itself, in an editor tab.

![Click a commit, then a file, to see its changes](docs/details.gif)

- **Branch colors:** orange has commits to pull, green has work to push, grey was deleted on the remote.

![Branch colors, and only the commits of your branch](docs/branches.gif)

## 0.13.1

- First public version: the commit graph, search, compare, and everyday Git actions.
- **Cherry-pick by dragging** a commit onto a branch.

![Drag a commit onto a branch](docs/cherry-pick.gif)

- **Line blame:** who changed a line, when, and why.

![Who changed this line, and why](docs/line-blame.gif)
