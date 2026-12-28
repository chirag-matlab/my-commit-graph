'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const git = require('../src/git');
const { makeRepo } = require('./helpers');

function start(t) {
  const made = makeRepo(t);
  const { repo, g, write } = made;
  const commit = (name) => { write(name, name); g('add', '.'); g('commit', '-qm', name); };
  g('checkout', '-qb', 'stage');
  ['s1', 's2', 's3'].forEach(commit);
  g('checkout', '-qb', 'task'); commit('t1');
  g('checkout', '-q', 'stage'); commit('s4');
  g('checkout', '-q', 'task'); g('merge', '-q', '--no-edit', 'stage'); commit('t2');
  g('checkout', '-q', 'stage'); g('merge', '-q', '--no-ff', '-m', 'merge task', 'task');
  const subjects = async (filter) => (await git.loadGraph(repo, { filter })).rows.map((r) => r.subject);
  return { ...made, commit, subjects };
}
const OWN = ['t2', "Merge branch 'stage' into task", 't1', 's3'];

test('a branch stops where it was created, even after merges both ways', async (t) => {
  const { repo, g, subjects } = start(t);
  assert.deepEqual(await subjects('refs/heads/task'), OWN);
  g('checkout', '-q', 'task');
  assert.deepEqual(await subjects('current'), OWN);
  const graph = await git.loadGraph(repo, { filter: 'current' });
  assert.equal(graph.hasMore, false);
  const firstPage = await git.loadGraph(repo, { filter: 'current', limit: 1 });
  assert.equal(firstPage.fork, graph.fork, 'the start is known before it is loaded');
  assert.deepEqual(graph.rows.filter((r) => r.isFork).map((r) => r.subject), ['s3']);
  assert.deepEqual(await git.search(repo, { filter: 'current', query: 's1' }), []);
});

test('it still finds the start without the branch log', async (t) => {
  const { g, subjects } = start(t);
  g('reflog', 'expire', '--expire=all', '--all');
  assert.deepEqual(await subjects('refs/heads/task'), OWN);
});

test('a branch copied from the remote starts at the fork, not at the remote tip', async (t) => {
  const { g, commit, subjects } = start(t);
  g('update-ref', 'refs/remotes/origin/task', 'task');
  g('branch', '-qD', 'task'); g('branch', '-q', '--no-track', 'task', 'origin/task');
  assert.deepEqual(await subjects('refs/remotes/origin/task'), OWN);
  g('checkout', '-q', 'task'); commit('t3');
  assert.deepEqual(await subjects('refs/heads/task'), ['t3', ...OWN]);
});

test('a branch made from another feature branch stops at that branch', async (t) => {
  const { g, commit, subjects } = start(t);
  g('checkout', '-qb', 'child', 'task'); commit('c1');
  assert.deepEqual(await subjects('refs/heads/child'), ['c1', 't2']);
});

test('main branches and new branches without commits show full history', async (t) => {
  const { g, subjects } = start(t);
  assert.equal((await subjects('refs/heads/stage')).length, 8);
  g('branch', 'fresh', 'stage');
  assert.equal((await subjects('refs/heads/fresh')).length, 8);
});

test('hiding merges leaves only the commits made on the branch', async (t) => {
  const { repo } = start(t);
  const options = { filter: 'refs/heads/task', hideMerges: true };
  const { rows } = await git.loadGraph(repo, options);
  assert.deepEqual(rows.map((r) => r.subject), ['t2', 't1', 's3']);
  assert.deepEqual(rows.map((r) => r.parents[0]), [rows[1].sha, rows[2].sha, undefined], 'the line has no gap');
  assert.deepEqual(await git.search(repo, { ...options, query: 'merge' }), []);
  assert.equal((await git.loadGraph(repo, { hideMerges: true })).rows.length, 8, 'all branches keep their merges');
});

test('commits pulled from the same remote branch count as branch commits', async (t) => {
  const { repo, g, commit, subjects } = start(t);
  g('checkout', '-qb', 'teammate', 'task'); commit('pulled');
  g('checkout', '-q', 'task'); commit('t3');
  g('merge', '-q', '-m', "Merge branch 'task' of https://example.com/repo into task", 'teammate');
  g('branch', '-qD', 'teammate');
  const [merge, ...rest] = await subjects('current');
  assert.match(merge, /^Merge branch 'task' of/);
  assert.deepEqual(rest, ['t3', 'pulled', ...OWN]);
  const { rows } = await git.loadGraph(repo, { filter: 'current', hideMerges: true });
  assert.deepEqual(rows.map((r) => r.subject), ['t3', 'pulled', 't2', 't1', 's3']);
  assert.deepEqual(rows.slice(0, 2).map((r) => r.parents), [[rows[2].sha], [rows[2].sha]]);
});
