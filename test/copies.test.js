'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const git = require('../src/git');
const { makeRepo } = require('./helpers');

/** main has A and B. "two" starts at A and copies B. "three" starts before A and copies both. */
function start(t) {
  const made = makeRepo(t);
  const { repo, g, write } = made;
  const commit = (name) => { write(name, name); g('add', '.'); g('commit', '-qm', name); };
  commit('base'); commit('A'); commit('B');
  g('checkout', '-qb', 'two', 'main~1'); g('cherry-pick', 'main');
  g('checkout', '-qb', 'three', 'main~2'); g('cherry-pick', 'main~1', 'main');
  const show = async () => {
    const graph = await git.loadGraph(repo);
    const at = (sha) => graph.copies[sha] ?? sha;
    return graph.rows.map((row) => [row.lane, row.subject, graph.refs.filter((ref) => at(ref.sha) === row.sha).map((ref) => ref.name).join()]);
  };
  return { ...made, commit, show };
}

test('branches with only copied work share one line, whichever branch you are on', async (t) => {
  const { g, show } = start(t);
  const oneLine = [[0, 'B', 'main,three,two'], [0, 'A', ''], [0, 'base', '']];
  for (const branch of ['three', 'two', 'main']) {
    g('checkout', '-q', branch);
    assert.deepEqual(await show(), oneLine, `on ${branch}`);
  }
});

test('a branch with its own work keeps its line, and the branch you are on is first', async (t) => {
  const { g, commit, show } = start(t);
  commit('mine');
  assert.deepEqual((await show()).map(([lane, subject, names]) => [lane, subject, names]).filter(([lane]) => lane === 0).map(([, subject]) => subject), ['mine', 'B', 'A', 'base']);
  g('checkout', '-q', 'main');
  const rows = await show();
  assert.ok(rows.some(([lane, subject, names]) => lane > 0 && subject === 'mine' && names === 'three'));
  assert.deepEqual(rows.filter(([lane]) => lane === 0).map(([, subject]) => subject), ['B', 'A', 'base']);
});

test('a copied fix on a branch without the rest of the work is not joined', async (t) => {
  const { g, show } = start(t);
  g('checkout', '-qb', 'release', 'main~2'); g('cherry-pick', 'main');
  g('checkout', '-q', 'main');
  assert.ok((await show()).some(([lane, subject, names]) => lane > 0 && subject === 'B' && names === 'release'));
});

test('every hidden copy says which branch it is on', async (t) => {
  const { repo, g } = start(t);
  g('checkout', '-q', 'main');
  const graph = await git.loadGraph(repo);
  const subjectOf = (sha) => graph.rows.find((row) => row.sha === sha).subject;
  const names = Object.entries(graph.copies).map(([sha, shown]) => [subjectOf(shown), graph.copyNames?.[sha]]).sort();
  assert.deepEqual(names, [['A', 'three'], ['B', 'three'], ['B', 'two']]);
});

test('a copy that is only on a remote branch has the remote name', async (t) => {
  const { repo, g } = start(t);
  g('update-ref', 'refs/remotes/origin/four', 'two');
  g('checkout', '-q', 'main'); g('branch', '-qD', 'two', 'three');
  const graph = await git.loadGraph(repo);
  assert.deepEqual(Object.keys(graph.copies).map((sha) => graph.copyNames[sha]), ['origin/four']);
});

test('main is known as a main branch, also on the remote', async (t) => {
  const { repo, g } = start(t);
  g('update-ref', 'refs/remotes/origin/main', 'main');
  const { refs } = await git.loadGraph(repo);
  assert.deepEqual(refs.filter((ref) => ref.isMain).map((ref) => ref.name), ['main', 'origin/main']);
});

test('searching for the ID of a hidden copy finds it', async (t) => {
  const { repo, g } = start(t);
  g('checkout', '-q', 'main');
  const [copy] = Object.keys((await git.loadGraph(repo)).copies);
  assert.deepEqual(await git.search(repo, { query: copy.slice(0, 8) }), [copy]);
});

test('the commit that is shown also says its own branch, not the branch of a copy', async (t) => {
  const { repo, g, write } = makeRepo(t);
  const commit = (name) => { write(name, name); g('add', '.'); g('commit', '-qm', name); };
  commit('base');
  g('checkout', '-qb', 'stage'); g('checkout', '-qb', 'feat'); commit('fix');
  g('checkout', '-q', 'stage'); g('cherry-pick', 'feat');
  g('checkout', '-q', 'feat'); commit('more');
  const graph = await git.loadGraph(repo);
  const [[copy, shown]] = Object.entries(graph.copies);
  assert.equal(graph.copyNames[shown], 'feat');
  assert.equal(graph.copyNames[copy], 'stage');
});
