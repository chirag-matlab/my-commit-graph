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
