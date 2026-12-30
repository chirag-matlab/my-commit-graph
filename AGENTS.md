# My Commit Graph: guide for coding agents

A Git graph for VS Code (and editors built on it), and for JetBrains IDEs. Plain JavaScript: no dependencies, no build step, no TypeScript. docs/guide.md says what each feature does for the user, and README.md is the short page for the stores. Read the files you will change, and their tests, before you edit.

## Read first

- Before you change anything the user sees in `media/`: [docs/interface.md](docs/interface.md).
- Before you change how data, messages, Git actions or JetBrains work: [docs/architecture.md](docs/architecture.md).

When your change makes one of these files wrong, correct it in the same change.

## Commands

- All tests: `npm test`. One file: `node --test test/pick.test.js`. While you work, run only the files you touch.
- See the pages in a browser, with real data and no Git actions: `node test/preview.js <repository> [port]`, then open `/?theme=dark` (also `light`, `hc`, `hc-light`) or `/compare`.
- Package the extension: `npm run package`.
- JetBrains plugin (needs Java 21, downloads a whole IDE): `cd jetbrains && ./gradlew buildPlugin`. Try it with `./gradlew runIde --args=/path/to/a/repository`.

## Where things are

- `src/`: the extension, CommonJS. `extension.js` registers commands, `panel.js` owns the graph page and answers its messages, `actions.js` runs actions that change a repository, `git.js` runs Git and reads its data, `errors.js` turns Git errors into plain words.
- `media/`: the pages, as browser ES modules. `graph.js` is the main one. They talk to `src/` only with `postMessage`.
- `jetbrains/`: a Kotlin plugin that runs the **same** `src/` and `media/` files in a hidden page. Its `resources/graph/` has small stand-ins for Node (`node.js`) and VS Code (`vscode.js`).
- `test/`: `.test.js` for `src/`, `.test.mjs` for `media/` and JetBrains. `makeRepo` in `helpers.js` makes a throwaway repository.

## Rules that are easy to break

- **`panel.js` and all it requires also run in JetBrains.** Using a new Node or VS Code function there means adding it to `node.js` or `vscode.js` too. Load your own files as `require('./name')` with single quotes, because the plugin finds them by that text.
- **Run Git through `run` in `git.js`**, with arguments as a list. It sets English messages, which `errors.js` reads, and never waits for a password.
- **A `media/` file tested with `loadPage` cannot import other files.** Keep logic worth testing in such a file, apart from the page.
- **Put text in pages with `el()` from `dom.js`, never `innerHTML`.** Commit messages and branch names are not trusted. The page allows no inline scripts or styles.
- **Colors, text sizes, corners, shadows and times come from `media/tokens.css`.** Check dark, light and both high contrast themes.
- **Anything with an open animation must have a close animation too.** Use the class `moves` with `show()` from `media/motion.js`. It must never just disappear.
- **Nothing in the graph page may move the rows.** Messages, bars and menus float over them. Movement follows Reduce Motion.
- **Never lose the user's work.** Actions that change history or push ask first, and offer Undo where they can. Test them on a throwaway repository.

## Style

- Simple English in the interface, comments and changelog: say what happens, and what stays the same. What a button or menu item says about itself goes in `media/texts.js`.
- Comments say why, in one line. Add no dependency.

## Releases

- `main` changes through pull requests. Do not commit, push or tag unless you are asked to.
- A version in `package.json` needs its own part in `CHANGELOG.md`; a test checks this. The first line of a new feature version is shown to users as the news.
- The tag `v1.2.3` publishes to both extension stores, and `jetbrains-v1.2.3` to JetBrains (version in `jetbrains/build.gradle.kts`). Do not rename `publish.yml`: the stores trust it by name.
- Keep plans and design notes out of the repository. New files at the top that users do not need go in `.vscodeignore`.
