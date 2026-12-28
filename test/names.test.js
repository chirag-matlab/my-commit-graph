'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const git = require('../src/git');
const { makeRepo } = require('./helpers');

function start(t) {
  const made = makeRepo(t);
  const { repo, g, write } = made;
  const commit = (name) => { write(name.replaceAll('/', '-'), name); g('add', '.'); g('commit', '-qm', name); };
  const branches = async (options) => Object.fromEntries((await git.loadGraph(repo, options)).rows.map((row) => [row.subject, row.branch && [row.branch.name, row.branch.mergedInto].filter(Boolean).join(' > ')]));
  commit('m1');
  return { ...made, commit, branches };
}

test('a commit says its branch, and work of main says main, also when a new branch is nearer', async (t) => {
  const { g, commit, branches } = start(t);
  g('checkout', '-qb', 'fix/login'); commit('f1'); commit('f2');
  g('checkout', '-q', 'main'); commit('m2'); commit('m3');
  assert.deepEqual(await branches(), { m1: 'main', m2: 'main', m3: 'main', f1: 'fix/login', f2: 'fix/login' });
});

test('a branch that was merged and deleted is known from the merge', async (t) => {
  const { g, commit, branches } = start(t);
  const messages = [
    ['fix/a', "Merge pull request #2911 from ShopDot2/fix/a"], ['fix/b', "Merge branch 'fix/b' into 'main'"],
    ['fix/c', "Merge remote-tracking branch 'origin/fix/c'"], ['fix/d', 'Merged in fix/d (pull request #7)'],
  ];
  for (const [name, message] of messages) {
    g('checkout', '-qb', name); commit(`${name} 1`); commit(`${name} 2`);
    g('checkout', '-q', 'main'); g('merge', '-q', '--no-ff', '-m', message, name); g('branch', '-qD', name);
  }
  const found = await branches();
  for (const [name, message] of messages) {
    assert.equal(found[`${name} 1`], `${name} > main`);
    assert.equal(found[`${name} 2`], `${name} > main`);
    assert.equal(found[message], 'main');
  }
});

test('a branch that still exists keeps its own name after a merge', async (t) => {
  const { g, commit, branches } = start(t);
  g('checkout', '-qb', 'fix/login'); commit('f1');
  g('checkout', '-q', 'main'); g('merge', '-q', '--no-ff', '-m', "Merge branch 'fix/login'", 'fix/login');
  assert.equal((await branches()).f1, 'fix/login');
});

test('no name is made up when the merge does not say one, or for the commit a branch starts from', async (t) => {
  const { g, commit, branches } = start(t);
  g('checkout', '-qb', 'gone'); commit('g1');
  g('checkout', '-q', 'main'); g('merge', '-q', '--no-ff', '-m', 'bring it in', 'gone'); g('branch', '-qD', 'gone');
  assert.equal((await branches()).g1, null);
  g('checkout', '-qb', 'late'); commit('l1'); g('checkout', '-q', 'main'); commit('m2'); g('checkout', '-q', 'late');
  assert.deepEqual(await branches({ filter: 'current' }), { l1: 'late', 'bring it in': null });
});
