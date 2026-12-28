'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const vscode = require('vscode');
const git = require('./git');
const { getBranches } = require('./branches');
const { openRevisions } = require('./panel');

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

/** Ask for a branch. The usual one comes first, then the newest work. */
async function pickBranch(store, repo, title, exclude) {
  const branches = await getBranches(repo);
  const base = await getBase(store, repo, branches);
  const rank = (branch) => (branch.full === base?.full ? 0 : branch.isLocal ? 1 : 2);
  const items = [...branches.local, ...branches.remote].filter((branch) => branch.full !== exclude)
    .sort((a, b) => rank(a) - rank(b) || b.time - a.time)
    .map((branch) => ({ label: branch.name, description: branch.age, branch }));
  return (await vscode.window.showQuickPick(items, { title, matchOnDescription: true }))?.branch;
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

/** Show one file: the branch's version on the left, the file on disk on the right. */
async function compareFileWith(repo, file, branch) {
  const sha = (await git.run(repo, ['rev-parse', '--verify', `${branch.full}^{commit}`])).trim();
  const isThere = (await git.run(repo, ['ls-tree', '--name-only', '-z', sha, '--', `:(top,literal)${file}`])) !== '';
  const onDisk = await fs.access(path.join(repo, file)).then(() => true, () => false);
  if (!isThere && !onDisk) throw new Error(`${path.basename(file)} is not on disk or in ${branch.name}.`);
  if (!isThere) vscode.window.showInformationMessage(`${path.basename(file)} does not exist in ${branch.name}, so the left side is empty.`);
  return openRevisions(repo, { path: file, sha: isThere ? sha : null }, { path: file, sha: onDisk ? git.WIP : null }, `${path.basename(file)} (${branch.name} ↔ yours)`);
}

/** target: a file from the explorer or an editor, or a file row of the sidebar. */
async function compareFile(store, target) {
  let repo;
  let file;
  if (target?.file) {
    ({ repo } = store);
    ({ file } = target);
  } else {
    const uri = target ?? vscode.window.activeTextEditor?.document.uri;
    if (uri?.scheme !== 'file') throw new Error('Open a file from your project first.');
    const real = await fs.realpath(uri.fsPath);
    repo = (await git.run(path.dirname(real), ['rev-parse', '--show-toplevel'])).trim();
    file = path.relative(repo, real).split(path.sep).join('/');
  }
  const branch = await pickBranch(store, repo, `Compare ${path.basename(file)} with`);
  if (branch) return compareFileWith(repo, file, branch);
}

module.exports = { getBase, changeBase, compareWithCurrent, compareWithBranch, closeComparison, compareFile, compareFileWith };
