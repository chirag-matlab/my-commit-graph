'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pickOnto, undoPick } = require('../src/pick');
const { makeRepo } = require('./helpers');

const TARGET = 'refs/heads/target';

function start(t) {
  const made = makeRepo(t);
  const { g, write } = made;
  const commit = (file, text, message) => { write(file, text); g('add', '.'); g('commit', '-qm', message); return g('rev-parse', 'HEAD'); };
  commit('a.txt', 'base\n', 'base'); g('branch', 'target');
  const good = commit('new.txt', 'n\n', 'good');
  return { ...made, commit, good, worktrees: () => g('worktree', 'list').split('\n').length };
}

test('a commit is copied to another branch without touching your files, and can be undone', async (t) => {
  const { repo, g, write, good, worktrees } = start(t);
  write('a.txt', 'unsaved work\n');
  const status = g('status', '--porcelain');
  const result = await pickOnto(repo, [good], TARGET);
  assert.equal(result.status, 'done');
  assert.equal(g('log', '-1', '--format=%s', 'target'), 'good');
  assert.deepEqual([g('branch', '--show-current'), g('status', '--porcelain'), worktrees()], ['main', status, 1]);
  await undoPick(repo, TARGET, result.before, result.after);
  assert.equal(g('log', '-1', '--format=%s', 'target'), 'base');
  await assert.rejects(undoPick(repo, TARGET, result.before, result.after), /newer commits/);
});

test('a conflict or a repeated commit leaves the branch as it was', async (t) => {
  const { repo, g, commit, good, worktrees } = start(t);
  const clash = commit('a.txt', 'main\n', 'clash');
  g('checkout', '-q', 'target'); commit('a.txt', 'target\n', 'theirs'); g('checkout', '-q', 'main');
  const before = g('rev-parse', 'target');
  assert.deepEqual(await pickOnto(repo, [clash], TARGET), { status: 'conflict', files: ['a.txt'], before, after: before });
  assert.equal(worktrees(), 1);
  await pickOnto(repo, [good], TARGET);
  assert.equal((await pickOnto(repo, [good], TARGET)).status, 'already');
  assert.equal((await pickOnto(repo, [good], 'refs/heads/main')).status, 'already');
});

test('a branch open in this folder or another one is updated there', async (t) => {
  const { repo, g, write, good } = start(t);
  const extra = `${repo}-extra`;
  t.after(() => fs.rmSync(extra, { recursive: true, force: true }));
  g('worktree', 'add', '-q', extra, 'target');
  const there = await pickOnto(repo, [good], TARGET);
  assert.ok(fs.existsSync(path.join(extra, 'new.txt')));
  await undoPick(repo, TARGET, there.before, there.after);
  assert.ok(!fs.existsSync(path.join(extra, 'new.txt')));
  g('worktree', 'remove', extra); g('checkout', '-q', 'target'); write('a.txt', 'my edit\n');
  const here = await pickOnto(repo, [good], TARGET);
  assert.ok(fs.existsSync(path.join(repo, 'new.txt')));
  await undoPick(repo, TARGET, here.before, here.after);
  assert.equal(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8'), 'my edit\n');
});

test('of a merge commit, the merged changes are copied', async (t) => {
  const { repo, g, commit } = start(t);
  g('checkout', '-qb', 'side', 'HEAD~1'); commit('side.txt', 's\n', 'side'); g('checkout', '-q', 'main');
  g('merge', '-q', '--no-ff', '-m', 'merge side', 'side');
  assert.equal((await pickOnto(repo, [g('rev-parse', 'HEAD')], TARGET)).status, 'done');
  assert.equal(g('ls-tree', '--name-only', 'target'), 'a.txt\nside.txt');
});

test('several commits go together, without the ones that are there already', async (t) => {
  const { repo, g, commit, good, worktrees } = start(t);
  const second = commit('second.txt', 's\n', 'second');
  const same = commit('same.txt', 'same\n', 'same');
  const last = commit('last.txt', 'l\n', 'last');
  g('checkout', '-q', 'target'); commit('same.txt', 'same\n', 'same work'); g('checkout', '-q', 'main');
  const result = await pickOnto(repo, [good, second, same, last], TARGET);
  assert.equal(result.status, 'done');
  assert.deepEqual(g('log', '--format=%s', 'target').split('\n'), ['last', 'second', 'good', 'same work', 'base']);
  await undoPick(repo, TARGET, result.before, result.after);
  assert.equal((await pickOnto(repo, [same], TARGET)).status, 'already');
  const clash = commit('a.txt', 'main\n', 'clash');
  g('checkout', '-q', 'target'); const before = commit('a.txt', 'target\n', 'theirs'); g('checkout', '-q', 'main');
  assert.equal((await pickOnto(repo, [good, clash], TARGET)).status, 'conflict');
  assert.deepEqual([g('rev-parse', 'target'), worktrees()], [before, 1], 'not even the first one was added');
});

test('a commit that the project refuses is an error, and leaves the branch as it was', async (t) => {
  const { repo, g, good } = start(t);
  g('checkout', '-q', 'target');
  const before = g('rev-parse', 'HEAD');
  const hook = path.join(repo, '.git', 'hooks', 'prepare-commit-msg');
  fs.mkdirSync(path.dirname(hook), { recursive: true }); fs.writeFileSync(hook, '#!/bin/sh\necho refused >&2\nexit 1\n', { mode: 0o755 });
  await assert.rejects(pickOnto(repo, [good], TARGET), /refused/);
  assert.deepEqual([g('rev-parse', 'HEAD'), g('status', '--porcelain')], [before, '']);
});
