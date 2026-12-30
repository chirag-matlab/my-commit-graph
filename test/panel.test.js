'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { makeRepo } = require('./helpers');

const load = Module._load;
Module._load = (name, ...rest) => (name === 'vscode' ? {} : load(name, ...rest));
const { GraphPanel } = require('../src/panel');

test('a new page starts with the last graph, and gets the real one only when it is different', async (t) => {
  const { repo, g } = makeRepo(t);
  g('commit', '-q', '--allow-empty', '-m', 'one');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'commit-graph-panel-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const context = { storageUri: { fsPath: dir }, extension: { packageJSON: { version: '1' } }, globalState: { get: (_, other) => other } };
  const open = async () => {
    const posted = [];
    const page = { store: { context, all: [repo], open: async () => ({ repo, shown: [repo] }) }, sendColors() {}, post: (type, data) => posted.push([type, data.graph?.rows.map((row) => row.subject)]) };
    await GraphPanel.prototype.load.call(page, { filter: 'all', limit: 1000, hideMerges: false, fresh: true, request: 1 });
    return posted;
  };
  const isKept = async (text) => { for (let i = 0; i < 100; i++) { if (fs.existsSync(path.join(dir, 'last-graph.json')) && fs.readFileSync(path.join(dir, 'last-graph.json'), 'utf8').includes(text)) return; await new Promise((resolve) => { setTimeout(resolve, 20); }); } assert.fail('not kept'); };
  assert.deepEqual(await open(), [['graph', ['one']]]);
  await isKept('one');
  assert.deepEqual(await open(), [['graph', ['one']], ['same', undefined]]);
  g('commit', '-q', '--allow-empty', '-m', 'two');
  assert.deepEqual(await open(), [['graph', ['one']], ['graph', ['two', 'one']]]);
  await isKept('two');
});
