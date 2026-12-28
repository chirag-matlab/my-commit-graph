'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { getBranches, groupBranches, waitsFor, describe } = require('../src/branches');
const { makeRepo } = require('./helpers');

const outline = (nodes) => nodes.map((n) => (n.children ? [n.label, outline(n.children)] : n.label));

test('branches are grouped, sorted and described', async (t) => {
  const { repo, g } = makeRepo(t);
  const commit = (message) => g('commit', '-q', '--allow-empty', '-m', message);
  commit('one');
  g('config', 'remote.origin.url', '/nowhere'); g('config', 'remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*');
  for (const name of ['fix/a', 'fix/b', 'feat/only', 'solo']) { g('checkout', '-qb', name, 'main'); commit(name); }
  g('update-ref', 'refs/remotes/origin/main', 'solo'); g('branch', '-q', '--set-upstream-to=origin/main', 'main');
  g('update-ref', 'refs/remotes/origin/fix/team', 'main');
  g('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  g('checkout', '-q', 'fix/a');

  const { local, remote } = await getBranches(repo);
  assert.deepEqual(outline(groupBranches(local)), ['fix/a', 'main', 'solo', 'feat/only', ['fix', ['b']]]);
  assert.deepEqual(outline(groupBranches(remote, 'origin/')), ['main', 'fix/team']);
  const text = (name) => describe(local.find((b) => b.name === name));
  assert.match(text('main'), /^↓1 · .+ ago$/);
  assert.match(text('solo'), /^not pushed · /);
  g('update-ref', '-d', 'refs/remotes/origin/main', 'solo');
  assert.match(describe((await getBranches(repo)).local.find((b) => b.name === 'main')), /^deleted on remote · /);
});

test('a branch waits for a pull before a push, and an unpushed branch waits for a push', () => {
  const branch = { isLocal: true, upstream: 'origin/x', gone: false, ahead: 0, behind: 0 };
  assert.equal(waitsFor(branch), null);
  assert.equal(waitsFor({ ...branch, ahead: 2 }), 'push');
  assert.equal(waitsFor({ ...branch, behind: 9 }), 'pull');
  assert.equal(waitsFor({ ...branch, ahead: 2, behind: 9 }), 'pull');
  assert.equal(waitsFor({ ...branch, upstream: '' }), 'push');
  assert.equal(waitsFor({ ...branch, gone: true }), 'gone');
  assert.equal(waitsFor({ ...branch, isLocal: false, upstream: '' }), null);
});
