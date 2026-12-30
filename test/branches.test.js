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

test('each branch says if it waits for a pull or a push, or lost its remote branch', async (t) => {
  const { repo, g } = makeRepo(t);
  const commit = (message) => g('commit', '-q', '--allow-empty', '-m', message);
  commit('one'); commit('two');
  g('config', 'remote.origin.url', '/nowhere'); g('config', 'remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*');
  const makeBranch = (name, local, remote) => {
    g('branch', name, local);
    if (!remote) return;
    g('update-ref', `refs/remotes/origin/${name}`, remote); g('branch', '-q', `--set-upstream-to=origin/${name}`, name);
  };
  g('checkout', '-qb', 'side', 'main~1'); commit('other work'); g('checkout', '-q', 'main');
  makeBranch('up-to-date', 'main', 'main');
  makeBranch('has-new-commits', 'main', 'main~1');
  makeBranch('is-behind', 'main~1', 'main');
  makeBranch('has-both', 'side', 'main');
  makeBranch('never-pushed', 'main');
  makeBranch('deleted-on-remote', 'main', 'main'); g('update-ref', '-d', 'refs/remotes/origin/deleted-on-remote');

  const { local, remote } = await getBranches(repo);
  const waiting = Object.fromEntries(local.map((branch) => [branch.name, waitsFor(branch)]));

  assert.deepEqual(waiting, {
    main: 'push', side: 'push', 'up-to-date': null, 'has-new-commits': 'push', 'never-pushed': 'push',
    'is-behind': 'pull', 'has-both': 'pull', // Git refuses a push until you pull
    'deleted-on-remote': 'gone',
  });
  assert.ok(remote.every((branch) => waitsFor(branch) === null), 'remote branches wait for nothing');
});

test('without a remote, a branch does not say that it is not pushed', async (t) => {
  const { repo, g } = makeRepo(t);
  g('commit', '-q', '--allow-empty', '-m', 'one');
  const look = async () => { const [branch] = (await getBranches(repo)).local; return [waitsFor(branch), describe(branch).includes('not pushed')]; };
  assert.deepEqual(await look(), [null, false]);
  g('remote', 'add', 'origin', repo);
  assert.deepEqual(await look(), ['push', true]);
});
