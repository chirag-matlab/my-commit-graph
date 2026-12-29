'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const git = require('../src/git');
const { makeRepo } = require('./helpers');

/** main: m1, m2. feature starts at m1 and has f1, f2. */
function start(t) {
  const made = makeRepo(t);
  const { repo, g, write } = made;
  const commit = (name) => { write(name, name); g('add', '.'); g('commit', '-qm', name); };
  commit('m1');
  g('checkout', '-qb', 'feature'); commit('f1');
  g('checkout', '-q', 'main'); commit('m2');
  g('checkout', '-q', 'feature'); commit('f2');
  const load = (options) => git.loadGraph(repo, options);
  return { ...made, commit, load };
}
const own = (graph) => graph.rows.filter((row) => row.own).map((row) => row.subject);
const coloured = (pieces) => pieces.filter(([, , isOwn]) => isOwn).length;
const rowOf = (graph, subject) => graph.rows.find((row) => row.subject === subject);

test('only commits made on the checked-out branch have colour, down to where it began', async (t) => {
  const { load } = start(t);
  const graph = await load();
  assert.deepEqual(own(graph), ['f2', 'f1']);
  assert.equal(coloured(rowOf(graph, 'm1').up), 1, 'the line reaches the commit it started from');
  assert.equal(coloured(rowOf(graph, 'm1').down), 0);
  assert.equal(coloured(rowOf(graph, 'm2').pass), 1, 'the line has no gap beside a commit of another branch');
  assert.equal(coloured(rowOf(graph, 'm2').down), 0);
});

test('on main, its whole line has colour, and merged branches stay grey', async (t) => {
  const { g, load } = start(t);
  g('checkout', '-q', 'main'); g('merge', '-q', '--no-ff', '-m', 'merge', 'feature');
  const graph = await load();
  assert.deepEqual(own(graph), ['merge', 'm2', 'm1']);
  assert.equal(coloured(rowOf(graph, 'merge').down), 1);
});

test('without a checked-out branch, the line below the commit has colour', async (t) => {
  const { g, load } = start(t);
  g('checkout', '-q', '--detach', 'feature~1');
  assert.deepEqual(own(await load()), ['f1', 'm1']);
});

test('a new branch without commits colours only its own commit', async (t) => {
  const { g, load } = start(t);
  g('checkout', '-qb', 'fresh', 'main');
  assert.deepEqual(own(await load()), ['m2']);
});

test('unsaved work has the colour of the branch', async (t) => {
  const { write, load } = start(t);
  write('m1', 'edited');
  const graph = await load();
  assert.deepEqual(graph.rows.filter((row) => row.own).map((row) => row.sha === git.WIP ? 'unsaved' : row.subject), ['unsaved', 'f2', 'f1']);
  assert.equal(coloured(graph.rows[0].down), 1);
});

test('another branch shown alone has colour', async (t) => {
  const { g, load } = start(t);
  g('checkout', '-q', 'main');
  assert.deepEqual(own(await load({ filter: 'refs/heads/feature' })), ['f2', 'f1']);
  g('checkout', '-q', 'feature');
  assert.deepEqual(own(await load({ filter: 'refs/heads/main' })), ['m2', 'm1']);
});

test('a checked-out commit that is not loaded yet colours nothing', async (t) => {
  const { g, load } = start(t);
  g('checkout', '-q', '--detach', 'main~1');
  const graph = await load({ limit: 1 });
  assert.deepEqual(graph.rows.map((row) => row.own), [false]);
  assert.deepEqual(own(await load()), ['m1']);
});

test('a branch that only followed main by fast-forward has no commits of its own', async (t) => {
  const { g, commit, load } = start(t);
  g('checkout', '-qb', 'late', 'main'); g('checkout', '-q', 'main'); commit('m3'); commit('m4');
  g('checkout', '-q', 'late'); g('merge', '-q', '--ff-only', 'main');
  assert.deepEqual(own(await load()), ['m4']);
  commit('l1');
  assert.deepEqual(own(await load()), ['l1'], 'work of main never counts as work of the branch');
});

test('a branch that main took over by fast-forward has no commits of its own', async (t) => {
  const { g, commit, load } = start(t);
  g('checkout', '-qb', 'late', 'main'); commit('l1'); commit('l2');
  g('checkout', '-q', 'main'); g('merge', '-q', '--ff-only', 'late'); g('checkout', '-q', 'late');
  assert.deepEqual(own(await load()), ['l2']);
});

test('your branch keeps its colour when its newest commit does the same work as an older one', async (t) => {
  const { repo, g, write } = makeRepo(t);
  write('a', '1'); g('add', '.'); g('commit', '-qm', 'base');
  write('a', '2'); g('commit', '-qam', 'work');
  const work = g('rev-parse', 'HEAD');
  g('revert', '--no-edit', 'HEAD'); g('update-ref', 'refs/remotes/origin/main', 'main');
  g('cherry-pick', work);
  const graph = await git.loadGraph(repo);
  assert.ok(own(graph).includes('work'), own(graph).join());
});

test('a merge is known as a merge, also when only its own branch is shown', async (t) => {
  const { g, load } = start(t);
  g('merge', '-q', '--no-ff', '-m', 'take main', 'main');
  for (const filter of ['all', 'current']) {
    const graph = await load({ filter });
    assert.deepEqual(graph.rows.filter((row) => row.isMerge).map((row) => row.subject), ['take main'], filter);
  }
});
