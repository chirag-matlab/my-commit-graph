# How it works

For anyone, person or agent, who changes how data moves between Git, the extension and the page.

## From Git to the screen

1. The page (`media/graph.js`) sends `load`.
2. `GraphPanel.load` in `src/panel.js` asks `RepoStore` (`src/store.js`) which repository is open, and calls `loadGraph` in `src/git.js`.
3. `loadGraph` reads Git, and prepares the rows with `lanes.js` (where lines go), `copies.js` (the same work stored twice), `names.js` (the branch of each commit) and `own.js` (your branch, and commits to pull).
4. The page gets `graph`, or `same` when nothing on screen would change. `media/rows.js` draws only the rows near the screen.

A new page first shows the graph of last time (`lastGraph.js`), until Git has answered.

## Messages

The page and `panel.js` only talk with `postMessage`. A new message needs both sides: `handle` in `src/panel.js`, and the `message` listener near the end of `media/graph.js`.

- To the extension: `load`, `details`, `compare`, `stats`, `search`, `diff`, `openFile`, `openOnDisk`, `copy`, `action`, `chooseRepos`, `openSidebar`, and settings to remember (`look`, `filesAs`, `hoverScrolls`, `tourSeen`).
- To the page: `graph`, `same`, `details`, `diff`, `stats`, `results`, `colors`, `show`, `changed`, `done`, `error`.

## An action, such as a cherry-pick

1. The page sends `action` with a name. The sidebar and file menus call the same `runAction` in `src/actions.js`, from `extension.js`.
2. `runAction` asks the user when needed, runs Git, and returns the text of the green message.
3. When Git fails, `src/errors.js` turns the error into a title, plain words and sometimes a button that solves it.
4. The graph loads again. `media/changes.js` compares before and after, and says which animation fits. `media/replay.js` moves the rows, lines and labels, and `media/scenes.js` shows the action itself, with the small parts from `media/effects.js`. `media/lines.js` knows which piece of a line is the same one as before, and keeps every line in its lane.

Deleting a commit on the remote is the only force push. `moveRemote` in `src/deleteCommit.js` does it, always with `--force-with-lease` and the commit we last saw there. The remote goes first, so that nothing changes here when it refuses.

Git takes several steps for one action, so the page can be told `changed` more than once. Only the last graph is shown. A refresh must not cut the movement off.

## Refreshing

`store.js` watches the Git files of every repository on offer. `refreshSoon` in `panel.js` joins changes that come close together, and waits while the page is hidden.

## JetBrains

The Gradle build copies `src/` and `media/` into the plugin. `host.js` runs `store.js`, `panel.js` and what they require in a hidden page. `node.js` and `vscode.js` stand in for Node and VS Code, and ask the Kotlin side for files, Git and dialogs. The sidebar, line blame and folder comparison are only in VS Code.
