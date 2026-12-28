'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const vscode = require('vscode');
const { runAction } = require('./actions');
const { GraphPanel, openDiff, contentProvider, VIEW_TYPE, FILE_SCHEME } = require('./panel');
const { RepoStore } = require('./store');
const { Sidebar, RepoList, stateColors, SECTION_NAMES } = require('./tree');
const compare = require('./compare');
const git = require('./git');
const { LineBlame, toggleLineBlame } = require('./blame');
const { isFeatureUpdate, headline } = require('./news');

/** Tell the user once what a new version brings. */
async function announceUpdate({ globalState, extension, extensionUri }) {
  const { version } = extension.packageJSON;
  // Versions before 0.15.0 did not store their number, but they did store the repositories.
  const before = globalState.get('version') ?? (globalState.get('repos') && '0.14.0');
  if (before === version) return;
  await globalState.update('version', version);
  if (!isFeatureUpdate(before, version)) return;
  const file = vscode.Uri.joinPath(extensionUri, 'CHANGELOG.md');
  const news = headline(await fs.readFile(file.fsPath, 'utf8'), version);
  const choice = await vscode.window.showInformationMessage(`My Commit Graph ${version}. ${news}`, "What's New");
  if (choice) await vscode.commands.executeCommand('markdown.showPreview', file);
}

function activate(context) {
  announceUpdate(context).catch((error) => console.error('My Commit Graph could not show its news:', error));
  const store = new RepoStore(context);
  const sidebar = new Sidebar(store);
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 0);
  status.name = 'My Commit Graph';
  status.text = '$(git-merge) Graph';
  status.tooltip = 'Open My Commit Graph';
  status.command = 'myCommitGraph.open';
  status.show();

  const command = (name, run) => vscode.commands.registerCommand(`myCommitGraph.${name}`, async (...args) => {
    try {
      // A row of the sidebar can belong to another repository than the open one. Acting on it opens that one.
      const [node] = args;
      if (node?.context && node.repo !== store.repo) await store.open(node.repo);
      await run(...args);
    } catch (error) {
      vscode.window.showErrorMessage(error.message);
    }
  });
  /** Run a Git action from the sidebar, with progress shown on the status bar. */
  const action = (name) => command(name, (node) => vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: 'Git is working…' }, async () => {
    const { repo } = await store.open();
    try {
      await runAction(repo, name, node?.target ?? {});
    } finally {
      store.changes.fire();
    }
  }));

  const openRepo = async (root) => {
    if (root === store.repo) return;
    await store.open(root);
    GraphPanel.current?.go({ repo: root, filter: 'all' });
  };

  context.subscriptions.push(
    status,
    sidebar.panel,
    new RepoList(store).panel,
    vscode.window.registerFileDecorationProvider(stateColors),
    command('openRepo', openRepo),
    ...SECTION_NAMES.flatMap((name) => [
      command(`section.${name}`, () => sidebar.show(name)),
      command(`section.${name}.active`, () => {}), // the blue button of the section that is open
    ]),
    command('refresh', () => { store.all = null; store.changes.fire(); }),
    new LineBlame(),
    command('toggleLineBlame', toggleLineBlame),
    command('showCommitOf', ({ repo, sha }) => GraphPanel.show(context, store, { repo, filter: 'all', sha })),
    command('openLineChange', async ({ repo, sha, path: file }) => {
      const details = await git.getDetails(repo, sha);
      const change = details.files.find((entry) => entry.path === file);
      if (!change) throw new Error('That commit did not change this file.');
      return openDiff(repo, { base: details.base, sha, file: change });
    }),
    command('open', () => GraphPanel.show(context, store)),
    command('showBranch', (node) => GraphPanel.show(context, store, node.command ? node.command[1] : node)),
    command('showCommit', (node) => GraphPanel.show(context, store, { repo: store.repo, filter: 'all', sha: node.target.sha })),
    command('openFile', ({ repo, ...change }) => openDiff(repo, change)),
    ...['changeBase', 'compareWithCurrent', 'compareWithBranch', 'closeComparison', 'compareFile'].map((name) =>
      command(name, (target) => compare[name](store, target))),
    command('loadMore', (more) => more()),
    command('openWorktree', ({ folder }) => vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(folder), { forceNewWindow: true })),
    command('showRepo', ({ repo }) => GraphPanel.show(context, store, { repo, filter: 'all' })),
    command('chooseRepos', () => store.choose()),
    command('switchRepo', async () => {
      const { repo, shown } = await store.open();
      const items = shown.map((root) => ({ label: path.basename(root), description: root === repo ? 'open now' : '', root }));
      const choice = await vscode.window.showQuickPick(items, { title: 'Open repository' });
      if (choice) await openRepo(choice.root);
    }),
    command('copy', ({ text }) => vscode.env.clipboard.writeText(text)),
    ...['checkoutRef', 'checkoutCommit', 'merge', 'deleteBranch', 'createBranch', 'createTag', 'cherryPick', 'pickOnto', 'pickOntoBranch', 'revert', 'stashSave', 'stashApply', 'stashDrop', 'fetch', 'pull', 'push'].map(action),
    vscode.workspace.registerTextDocumentContentProvider(FILE_SCHEME, contentProvider),
    vscode.window.registerWebviewPanelSerializer(VIEW_TYPE, {
      async deserializeWebviewPanel(panel) {
        new GraphPanel(panel, context, store);
      },
    }),
  );
}

module.exports = { activate };
