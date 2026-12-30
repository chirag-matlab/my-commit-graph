'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { makeRepo } = require('./helpers');

// A stand-in for the parts of the editor that hold what a row shows.
const vscode = {
  TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
  ThemeColor: class { constructor(id) { this.id = id; } },
  ThemeIcon: class { constructor(id, color) { Object.assign(this, { id, color }); } },
  TreeItem: class { constructor(label) { this.label = label; } },
  EventEmitter: class { event() {} fire() {} },
  Uri: { from: (parts) => parts },
  window: { createTreeView: () => ({}) }, commands: { executeCommand() {} },
};
const load = Module._load;
Module._load = (name, ...rest) => (name === 'vscode' ? vscode : load(name, ...rest));
const { Sidebar, stateColors } = require('../src/tree');

test('a comparison in the sidebar has colors where there is something to see, and is grey where there is not', async (t) => {
  const { repo, g, write } = makeRepo(t);
  const commit = (name) => { write(name, name); g('add', '.'); g('commit', '-qm', name); };
  commit('base'); g('checkout', '-qb', 'fix'); g('checkout', '-q', 'main'); commit('newer'); g('checkout', '-q', 'fix');
  const memory = { get: (_, other) => other, update() {} };
  const sidebar = new Sidebar({ repo, onDidChange() {}, open: async () => ({ repo, shown: [repo] }), context: { workspaceState: memory, globalState: memory } });
  const find = async (nodes, label) => {
    for (const node of nodes) {
      if (node.label.startsWith(label)) return node;
      if (node.children && !/^(Compare|Load)/.test(node.label)) { const inside = await find(await sidebar.getChildren(node), label); if (inside) return inside; }
    }
    return null;
  };
  const compare = await find(await sidebar.getChildren(), 'Compare with');
  const look = (await sidebar.getChildren(compare)).map((node) => {
    const item = sidebar.getTreeItem(node);
    return [item.label, item.resourceUri && stateColors.provideFileDecoration(item.resourceUri)?.color.id, item.iconPath.color?.id];
  });
  assert.deepEqual(look, [
    ['0 commits only in fix', 'disabledForeground', 'disabledForeground'],
    ['1 commit only in main', 'charts.orange', 'charts.orange'],
    ['0 changed files', 'disabledForeground', 'disabledForeground'],
  ]);
});

test('a stopped cherry-pick is on top of the branches, with its files and what you can do', async (t) => {
  const { repo, g, write } = makeRepo(t);
  const commit = (file, text) => { write(file, text); g('add', '.'); g('commit', '-qm', text.trim()); };
  commit('a.txt', 'base\n'); g('checkout', '-qb', 'fix'); commit('a.txt', 'fix\n'); g('checkout', '-q', 'main'); commit('a.txt', 'main\n');
  const memory = { get: (_, other) => other, update() {} };
  const sidebar = new Sidebar({ repo, onDidChange() {}, open: async () => ({ repo, shown: [repo] }), context: { workspaceState: memory, globalState: memory } });
  assert.equal((await sidebar.getChildren())[0].label, 'main');
  assert.throws(() => g('cherry-pick', 'fix'));
  const [pick] = await sidebar.getChildren();
  assert.deepEqual([pick.label, pick.description, pick.context], ['Cherry-pick: 1 conflict', 'fix', 'pickConflict']);
  const [file] = await sidebar.getChildren(pick);
  assert.deepEqual([file.label, file.command[0], file.command[1].target.path], ['a.txt', 'openConflict', 'a.txt']);
  write('a.txt', 'both\n');
  const [ready] = await sidebar.getChildren();
  assert.deepEqual([ready.label, ready.context, ready.children], ['Cherry-pick: ready to finish', 'pickReady', undefined]);
});

test('a click on a branch opens it, and its buttons fit what it can do', async (t) => {
  const { repo, g } = makeRepo(t);
  g('commit', '-q', '--allow-empty', '-m', 'one');
  g('remote', 'add', 'origin', repo); g('update-ref', 'refs/remotes/origin/main', 'HEAD'); g('branch', '-q', '--set-upstream-to=origin/main');
  g('branch', '--no-track', 'fresh'); g('commit', '-q', '--allow-empty', '-m', 'two');
  const memory = { get: (_, other) => other, update() {} };
  const sidebar = new Sidebar({ repo, onDidChange() {}, open: async () => ({ repo, shown: [repo] }), context: { workspaceState: memory, globalState: memory } });
  const nodes = await sidebar.getChildren();
  assert.deepEqual(nodes.map((node) => [node.label, node.context, sidebar.getTreeItem(node).command]), [['main', 'currentBranch.fetch.pull.push', undefined], ['fresh', 'localBranch.push', undefined]]);
  const { menus } = require('../package.json').contributes;
  const buttons = (context) => menus['view/item/context'].filter(({ group, when }) => group.startsWith('inline') && new RegExp(when.match(/viewItem =~ \/(.*)\/$/)?.[1] ?? '^$').test(context))
    .sort((a, b) => a.group.localeCompare(b.group)).map(({ command }) => command.split('.')[1]);
  assert.deepEqual(buttons(nodes[0].context), ['fetchBranch', 'pull', 'push', 'showBranch']);
  assert.deepEqual(buttons('localBranch.fetch.pull'), ['fetchBranch', 'pullBranch', 'showBranch', 'checkoutRef']);
  assert.deepEqual(buttons('localBranch.push'), ['pushBranch', 'showBranch', 'checkoutRef']);
  assert.deepEqual(buttons('remoteBranch.fetch'), ['fetchBranch', 'showBranch', 'checkoutRef']);
});
