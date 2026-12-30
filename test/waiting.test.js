'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const git = require('../src/git');
const { makeRepo } = require('./helpers');

/** topic has "mine", and its copy on the remote has two commits more. */
function start(t) {
  const made = makeRepo(t);
  const { repo, g, write } = made;
  const commit = (name) => { write(name, name); g('add', '.'); g('commit', '-qm', name); };
  commit('base');
  g('remote', 'add', 'origin', repo);
  g('checkout', '-qb', 'topic'); commit('mine'); commit('theirs 1'); commit('theirs 2');
  g('update-ref', 'refs/remotes/origin/topic', 'HEAD');
  g('reset', '-q', '--hard', 'HEAD~2');
  g('branch', '-q', '--set-upstream-to=origin/topic');
  return { ...made, commit, load: (options) => git.loadGraph(repo, options) };
}
const nameOf = (row) => (row.sha === git.WIP ? 'unsaved' : row.subject);
const look = (graph) => graph.rows.map((row) => [nameOf(row), row.lane, row.own]);
const marks = (graph, subject, part) => graph.rows.find((row) => nameOf(row) === subject)[part].map(([lane, , mark]) => [lane, mark]);

test('commits to pull go straight above your newest commit', async (t) => {
  const graph = await start(t).load();
  assert.deepEqual(look(graph), [['theirs 2', 0, 'waits'], ['theirs 1', 0, 'waits'], ['mine', 0, true], ['base', 0, false]]);
  assert.deepEqual(marks(graph, 'theirs 2', 'down'), [[0, 'waits']]);
  assert.deepEqual(marks(graph, 'mine', 'up'), [[0, 'waits']]);
  assert.deepEqual(marks(graph, 'mine', 'down'), [[0, true]]);
});

test('with uncommitted work they wait beside it', async (t) => {
  const { write, load } = start(t);
  write('mine', 'edited');
  const graph = await load();
  assert.deepEqual(look(graph), [['unsaved', 0, true], ['theirs 2', 1, 'waits'], ['theirs 1', 1, 'waits'], ['mine', 0, true], ['base', 0, false]]);
  assert.deepEqual(marks(graph, 'theirs 1', 'pass'), [[0, true]]);
  assert.deepEqual(marks(graph, 'mine', 'up').sort(), [[0, true], [1, 'waits']]);
});

test('when both sides have new commits it stays a fork, and yours is the first line', async (t) => {
  const { commit, load } = start(t);
  commit('also mine');
  const graph = await load();
  const [lane, own] = ['also mine', 'theirs 2'].map((name) => look(graph).find(([subject]) => subject === name));
  assert.deepEqual([lane, own], [['also mine', 0, true], ['theirs 2', 1, 'waits']]);
});

test('nothing waits when the remote has nothing new, or when it is not the remote copy of your branch', async (t) => {
  const { g, load } = start(t);
  g('branch', '-q', '--unset-upstream');
  assert.ok(!(await load()).rows.some((row) => row.own === 'waits'));
  g('branch', '-q', '--set-upstream-to=origin/topic'); g('merge', '-q', '--ff-only', 'origin/topic');
  assert.ok(!(await load()).rows.some((row) => row.own === 'waits'));
});

test('a main branch that already merged the commits to pull stays grey', async (t) => {
  const { g, write, load } = start(t);
  g('checkout', '-q', '-b', 'stage', 'HEAD~1'); g('merge', '-q', '--no-ff', '-m', 'take topic', 'origin/topic'); g('checkout', '-q', 'topic');
  let graph = await load();
  assert.deepEqual(look(graph).slice(0, 2), [['take topic', 1, false], ['theirs 2', 0, 'waits']]);
  assert.deepEqual(marks(graph, 'theirs 2', 'up'), [[0, false]], 'the line from the merge is not yours');
  write('mine', 'edited');
  graph = await load();
  assert.deepEqual(look(graph).slice(1, 3), [['take topic', 1, false], ['theirs 2', 2, 'waits']]);
  assert.deepEqual(marks(graph, 'theirs 2', 'down'), [[2, 'waits']]);
});
