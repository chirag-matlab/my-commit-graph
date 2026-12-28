'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const vscode = require('vscode');
const git = require('./git');
const { getBranches } = require('./branches');
const { openRevisions, fileUri } = require('./panel');
const { findRepos } = require('./repos');

/** The usual branch to compare with, best first, when the user has not chosen one. */
const USUAL_BASES = ['stage', 'staging', 'development', 'develop', 'dev', 'main', 'master'];

const baseKey = (repo) => `base:${repo}`;

/** The branch that this repository's work is compared with. */
async function getBase(store, repo, { local, remote }) {
  const all = [...remote, ...local];
  const chosen = all.find((branch) => branch.full === store.context.workspaceState.get(baseKey(repo)));
  if (chosen) return chosen;
  const usual = USUAL_BASES.flatMap((name) => all.filter((branch) => branch.name.replace(/^origin\//, '') === name));
  return usual[0] ?? null;
}

const lastKey = (repo) => `lastCompared:${repo}`;
const heading = (label) => ({ label, kind: vscode.QuickPickItemKind.Separator });

/** Ask for a branch. The last one used and the usual one come first, so Enter is often enough. */
async function pickBranch(store, repo, title, exclude) {
  const { workspaceState } = store.context;
  const load = async () => {
    const branches = await getBranches(repo);
    const all = [...branches.local, ...branches.remote].filter((branch) => branch.full !== exclude).sort((x, y) => y.time - x.time);
    const base = await getBase(store, repo, branches);
    const first = [...new Set([workspaceState.get(lastKey(repo)), base?.full])]
      .map((full) => all.find((branch) => branch.full === full)).filter(Boolean);
    const rest = all.filter((branch) => !first.includes(branch));
    const group = (label, list) => (list.length ? [heading(label), ...list.map((branch) => ({
      label: branch.name, description: [branch.current && 'current branch', branch.age].filter(Boolean).join(' · '), branch,
    }))] : []);
    return [
      ...group('Suggested', first),
      ...group('Local branches', rest.filter((branch) => branch.isLocal)),
      ...group('Remote branches', rest.filter((branch) => !branch.isLocal)),
    ];
  };
  const branch = (await vscode.window.showQuickPick(load(), { title, placeHolder: 'Search branches' }))?.branch;
  if (branch) await workspaceState.update(lastKey(repo), branch.full);
  return branch;
}

async function changeBase(store) {
  const { repo } = await store.open();
  const branch = await pickBranch(store, repo, 'Compare branches with');
  if (!branch) return;
  await store.context.workspaceState.update(baseKey(repo), branch.full);
  store.changes.fire();
}

const toSide = (node) => ({ full: node.target.ref, name: node.text });

async function showComparison(store, base, head) {
  store.comparison = { repo: store.repo, base, head };
  await vscode.commands.executeCommand('setContext', 'myCommitGraph.comparing', true);
  await vscode.commands.executeCommand('myCommitGraph.section.compare');
  await vscode.commands.executeCommand('myCommitGraph.sidebar.focus');
}

/** What does the current branch have that this one does not? */
async function compareWithCurrent(store, node) {
  const { branch } = await git.getHead(store.repo);
  return showComparison(store, toSide(node), { full: 'HEAD', name: branch ?? 'current commit' });
}

async function compareWithBranch(store, node) {
  const branch = await pickBranch(store, store.repo, `Compare ${node.text} with`, node.target.ref);
  if (branch) return showComparison(store, branch, toSide(node));
}

async function closeComparison(store) {
  store.comparison = null;
  await vscode.commands.executeCommand('setContext', 'myCommitGraph.comparing', false);
  await vscode.commands.executeCommand(`myCommitGraph.section.${store.context.workspaceState.get('section', 'branches')}`);
}

const commitOf = async (repo, branch) => (await git.run(repo, ['rev-parse', '--verify', `${branch.full}^{commit}`])).trim();

/** Show one file: the branch's version on the left, the file on disk on the right. */
async function compareFileWith(repo, file, branch) {
  const name = path.basename(file);
  const sha = await commitOf(repo, branch);
  const isThere = (await git.run(repo, ['ls-tree', '--name-only', '-z', sha, '--', `:(top,literal)${file}`])) !== '';
  const onDisk = await fs.access(path.join(repo, file)).then(() => true, () => false);
  if (!isThere && !onDisk) throw new Error(`${name} is not on disk or in ${branch.name}.`);
  if (isThere && onDisk && await git.isSameOnDisk(repo, sha, file)) return SAME;
  if (!isThere) vscode.window.showInformationMessage(`${name} does not exist in ${branch.name}, so the left side is empty.`);
  return openRevisions(repo, { path: file, sha: isThere ? sha : null }, { path: file, sha: onDisk ? git.WIP : null }, `${name} (${branch.name} ↔ yours)`);
}

const SAME = Symbol('nothing to compare');

/** List the files of a folder that differ from the branch. An empty folder name is the whole repository. */
async function compareFolderWith(store, repo, folder, branch) {
  const files = await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: `Comparing with ${branch.name}…` },
    async () => git.compareWithDisk(repo, await commitOf(repo, branch), folder));
  if (!files.length) return SAME;
  store.folderComparison = { repo, folder, branch };
  store.changes.fire();
  await vscode.commands.executeCommand('setContext', 'myCommitGraph.comparingFolder', true);
  await vscode.commands.executeCommand('myCommitGraph.folderComparison.focus');
}

async function closeFolderComparison(store) {
  store.folderComparison = null;
  await vscode.commands.executeCommand('setContext', 'myCommitGraph.comparingFolder', false);
}

/** The repository of a folder or file. A folder that only holds repositories asks which one. */
async function findRepoOf(place, isFolder) {
  const top = await git.run(isFolder ? place : path.dirname(place), ['rev-parse', '--show-toplevel']).then((out) => out.trim(), () => null);
  if (top) return { repo: top, item: path.relative(top, place).split(path.sep).join('/') };
  const inside = isFolder ? await findRepos([place], []) : [];
  if (!inside.length) throw new Error(`${path.basename(place)} is not in a Git repository.`);
  const items = inside.map((root) => ({ label: path.basename(root), description: path.relative(place, root), root }));
  const choice = items.length === 1 ? items[0] : await vscode.window.showQuickPick(items, { title: `Which repository in ${path.basename(place)}?`, placeHolder: 'Search repositories' });
  return choice && { repo: choice.root, item: '' };
}

/** target: a file or folder from the explorer, an editor, or a file row of the sidebar. */
async function compareItem(store, target) {
  if (target?.file) return chooseAndCompare(store, target.repo, target.file, false);
  const uri = target ?? vscode.window.activeTextEditor?.document.uri;
  const found = await locate(uri);
  if (found) await chooseAndCompare(store, found.repo, found.item, found.isFolder);
}

/** Where a file or folder of the editor is: { repo, item, isFolder }. Nothing when the user does not choose a repository. */
async function locate(uri) {
  if (uri?.scheme !== 'file') throw new Error('Open a file from your project first.');
  const place = await fs.realpath(uri.fsPath);
  const isFolder = (await fs.stat(place)).isDirectory();
  const found = await findRepoOf(place, isFolder);
  return found && { ...found, isFolder };
}

async function chooseAndCompare(store, repo, item, isFolder) {
  const name = path.basename(item || repo);
  const branch = await pickBranch(store, repo, `Compare ${name} with`);
  if (!branch) return;
  const result = await (isFolder ? compareFolderWith(store, repo, item, branch) : compareFileWith(repo, item, branch));
  if (result !== SAME) return;
  const isIgnored = item && (await git.run(repo, ['check-ignore', '--', item], { okCodes: [0, 1] })) !== '';
  const text = isIgnored && isFolder ? `Git ignores ${name}, so there is nothing to compare.` : `${name} is the same in ${branch.name}.`;
  const again = await vscode.window.showInformationMessage(text, 'Choose Another Branch');
  if (again) await chooseAndCompare(store, repo, item, isFolder);
}

const changeFolderBranch = (store) => chooseAndCompare(store, store.folderComparison.repo, store.folderComparison.folder, true);

/** What a folder comparison lists, read again each time so that it follows your edits. */
async function folderDifferences({ repo, folder, branch }) {
  const sha = await commitOf(repo, branch);
  return { sha, files: await git.compareWithDisk(repo, sha, folder) };
}

/** Every difference in one scrolling tab. */
async function openAllDifferences({ folderComparison }) {
  const { repo, folder, branch } = folderComparison;
  const { sha, files } = await folderDifferences(folderComparison);
  const changes = files.map((file) => {
    const { left, right } = sidesOf(sha, file);
    return [fileUri(repo, git.WIP, file.path), left.sha && fileUri(repo, left.sha, left.path), right.sha && fileUri(repo, right.sha, right.path)]
      .map((uri) => uri || undefined);
  });
  await vscode.commands.executeCommand('vscode.changes', `${path.basename(folder || repo)} (${branch.name} ↔ yours)`, changes);
}

const sidesOf = (sha, file) => ({
  left: { path: file.oldPath, sha: file.status === 'A' ? null : sha },
  right: { path: file.path, sha: file.status === 'D' ? null : git.WIP },
});

const openDifference = (store, { repo, sha, file, branch }) => {
  const { left, right } = sidesOf(sha, file);
  return openRevisions(repo, left, right, `${path.basename(file.path)} (${branch} ↔ yours)`);
};

module.exports = {
  getBase, changeBase, compareWithCurrent, compareWithBranch, closeComparison, compareItem, compareFileWith, locate,
  changeFolderBranch, closeFolderComparison, folderDifferences, openAllDifferences, openDifference,
};
