import test from 'node:test';
import assert from 'node:assert/strict';
import { loadPage } from './helpers.mjs';

const { changesOf, branchesOf } = await loadPage('changes.js');

const row = (sha, subject = sha, own = true) => ({ sha, subject, written: subject.length, email: 'a@example.com', own });
const work = (files) => ({ sha: 'WIP', subject: `Uncommitted changes (${files} files)`, written: null, email: '', own: true });
const graph = (rows, refs = {}) => ({ rows, refs: Object.entries(refs).map(([full, sha]) => ({ full, sha })) });

test('a pull fills the commits that waited, and moves the label of your branch', () => {
  const before = graph([row('c', 'c', 'waits'), row('b', 'b', 'waits'), row('a')], { main: 'a', 'origin/main': 'c' });
  const found = changesOf(before, graph([row('c'), row('b'), row('a')], { main: 'c', 'origin/main': 'c' }), { name: 'pull' });
  assert.deepEqual([found.pulled, found.labels, found.trip, found.added, found.removed], [['c', 'b'], ['main'], null, [], []]);
});

test('a cherry-pick goes from the commit to its copy, also with several', () => {
  const before = graph([row('b', 'two'), row('a', 'one'), row('r')], { release: 'r' });
  const after = graph([row('b2', 'two'), row('a2', 'one'), row('b', 'two'), row('a', 'one'), row('r')], { release: 'b2' });
  const { trip, labels } = changesOf(before, after, { name: 'pickOnto', shas: ['a', 'b'] });
  assert.deepEqual([trip, labels], [{ from: 'b', to: ['b2', 'a2'], text: 'two', count: 2 }, ['release']]);
});

test('a revert comes out of the commit it undoes', () => {
  const after = graph([row('x', 'Revert "one"'), row('b', 'two'), row('a', 'one')]);
  assert.deepEqual(changesOf(graph([row('b', 'two'), row('a', 'one')]), after, { name: 'revert', sha: 'a' }).trip, { from: 'a', to: ['x'], text: 'Revert "one"', count: 1 });
});

test('newer commits stay the same commits when one below them is deleted', () => {
  const before = graph([row('c', 'three'), row('b', 'two'), row('a', 'one')], { main: 'c' });
  const after = graph([row('c2', 'three'), row('a', 'one')], { main: 'c2' });
  const { oldSha, removed, added, labels, trip } = changesOf(before, after, { name: 'deleteCommit', sha: 'b' });
  assert.deepEqual([[...oldSha], removed, added, labels, trip], [[['c2', 'c']], ['b'], [], [], null]);
});

test('a commit whose changes are kept goes into the uncommitted changes', () => {
  const before = graph([work(1), row('b', 'two'), row('a', 'one')]);
  for (const name of ['deleteCommit', 'reset']) {
    assert.deepEqual(changesOf(before, graph([work(3), row('a', 'one')]), { name, sha: 'b' }).trip, { from: 'b', to: ['WIP'], text: 'two', count: 1 });
  }
  assert.equal(changesOf(before, graph([work(1), row('a', 'one')]), { name: 'deleteCommit', sha: 'b' }).trip, null);
});

test('it also goes there when the commit was pushed, and so stays in the graph', () => {
  const before = graph([row('b', 'two'), row('a', 'one')]);
  const after = graph([work(1), row('b', 'two', 'waits'), row('a', 'one')]);
  assert.deepEqual(changesOf(before, after, { name: 'deleteCommit', sha: 'b' }).trip, { from: 'b', to: ['WIP'], text: 'two', count: 1 });
});

test('each action has its own animation', () => {
  const kindOf = (before, after, action) => changesOf(before, after, action).kind;
  const two = graph([row('b', 'two'), row('a', 'one')]);
  assert.equal(kindOf(two, graph([row('b2', 'two'), row('b', 'two'), row('a', 'one')]), { name: 'pickOnto', shas: ['b'] }), 'copy');
  assert.equal(kindOf(two, graph([row('x', 'Revert "two"'), row('b', 'two'), row('a', 'one')]), { name: 'revert', sha: 'b' }), 'revert');
  assert.equal(kindOf(two, graph([row('a', 'one')]), { name: 'deleteCommit', sha: 'b' }), 'delete');
  assert.equal(kindOf(two, graph([work(1), row('a', 'one')]), { name: 'deleteCommit', sha: 'b' }), 'keep');
  assert.equal(kindOf(graph([row('b', 'two', 'waits'), row('a', 'one')]), two, { name: 'pull' }), 'pull');
  assert.equal(kindOf(two, two, { name: 'undo' }), '');
});

test('a push names the commits that went to the remote, from the oldest to the newest', () => {
  const rows = [['d', 'c'], ['x', 'a'], ['c', 'b'], ['b', 'a'], ['a']].map(([sha, ...parents]) => ({ ...row(sha), parents }));
  const refs = (sha) => [{ full: 'main', sha: 'd', kind: 'branch' }, { full: 'origin/main', sha, kind: 'remote' }];
  const found = changesOf({ rows, refs: refs('a') }, { rows, refs: refs('d') }, { name: 'push' });
  assert.deepEqual([found.kind, found.pushed], ['push', ['b', 'c', 'd']]);
});

test('commits that only fall off the end of the page are not deleted', () => {
  assert.deepEqual(changesOf(graph([row('b'), row('a')]), graph([row('c'), row('b')]), { name: 'pull' }).removed, []);
});

test('after an Undo the branches are where they were', () => {
  const refs = (sha) => graph([], { main: sha }).refs;
  assert.equal(branchesOf(refs('a')), branchesOf(refs('a')));
  assert.notEqual(branchesOf(refs('a')), branchesOf(refs('b')));
});
