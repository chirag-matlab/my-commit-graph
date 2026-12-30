'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { unfinishedPick, finishPick, skipPick, cancelPick } = require('../src/unfinished');
const git = require('../src/git');
const { recentPicks } = require('../src/pick');
const { makeRepo } = require('./helpers');

/** On main, "clash" changes a line of a.txt that topic changed too. The pick onto topic has stopped. */
function start(t, { prepare = () => {}, clash = ({ write }) => write('a.txt', 'main\n'), theirs = ({ write }) => write('a.txt', 'topic\n') } = {}) {
  const made = makeRepo(t);
  const { g, write } = made;
  const commit = (message) => { g('add', '-A'); g('commit', '-qm', message); return g('rev-parse', 'HEAD'); };
  write('a.txt', 'base\n'); write('b.txt', 'base\n'); prepare(made); commit('base');
  g('checkout', '-qb', 'topic'); theirs(made); const before = commit('theirs');
  g('checkout', '-q', 'main'); clash(made); const sha = commit('clash');
  g('checkout', '-q', 'topic');
  const pick = (...shas) => assert.throws(() => g('cherry-pick', ...shas));
  return { ...made, commit, sha, before, pick };
}
const states = (pick) => pick.left.map((file) => [file.path, file.state]);

test('fixing the file on disk is enough to finish, and the message is kept', async (t) => {
  const { repo, g, write, sha, pick } = start(t);
  assert.equal(await unfinishedPick(repo), null);
  pick(sha);
  const waiting = await unfinishedPick(repo);
  assert.deepEqual([waiting.sha, waiting.subject, waiting.branch, states(waiting)], [sha, 'clash', 'topic', [['a.txt', 'marked']]]);
  await assert.rejects(finishPick(repo, sha), (error) => /still have conflicts/.test(error.message) && error.files[0] === 'a.txt');
  write('a.txt', 'both\n');
  write('b.txt', 'my own edit\n'); // not part of the pick
  assert.deepEqual((await unfinishedPick(repo)).left, []);
  assert.equal(await finishPick(repo, sha), 'done');
  assert.equal(await unfinishedPick(repo), null);
  assert.equal(g('log', '-1', '--format=%B'), 'clash');
  assert.equal(g('show', '--format=', '--name-only', 'HEAD'), 'a.txt');
  assert.equal(g('status', '--porcelain'), 'M b.txt');
  assert.deepEqual(await recentPicks(repo), ['refs/heads/topic']);
  await assert.rejects(finishPick(repo, sha), /already finished/);
});

test('a file that was staged with its conflict lines does not get into the commit', async (t) => {
  const { repo, g, write, sha, pick } = start(t);
  pick(sha);
  g('add', 'a.txt');
  assert.deepEqual(states(await unfinishedPick(repo)), [['a.txt', 'marked']]);
  await assert.rejects(finishPick(repo, sha), /still have conflicts/);
  write('a.txt', 'both\n');
  assert.equal(await finishPick(repo, sha), 'done');
  assert.equal(g('show', 'HEAD:a.txt'), 'both');
});

test('a file without conflict lines still waits for a choice', async (t) => {
  const deleted = start(t, { theirs: ({ repo }) => fs.rmSync(path.join(repo, 'a.txt')) });
  deleted.pick(deleted.sha);
  const { files } = await git.getDetails(deleted.repo, 'WIP');
  assert.deepEqual(files.map(({ path: name, status, isConflict }) => [name, status, isConflict]), [['a.txt', 'A', true]]); // the branch does not have it, so there is nothing on the left side
  assert.equal((await git.loadGraph(deleted.repo)).rows[0].conflicts, 1);
  assert.ok((await git.fileDiff(deleted.repo, { base: deleted.before, sha: 'WIP', file: files[0] })).lines.some(({ text }) => text === 'main'));
  assert.deepEqual(states(await unfinishedPick(deleted.repo)), [['a.txt', 'choose']]);
  const locked = start(t, { prepare: ({ write }) => write('.gitattributes', 'a.txt -merge\n') });
  locked.pick(locked.sha);
  assert.deepEqual(states(await unfinishedPick(locked.repo)), [['a.txt', 'choose']]);
  locked.g('add', 'a.txt'); // this keeps the version of the branch, so nothing is left to add
  assert.equal(await finishPick(locked.repo, locked.sha), 'empty');
  assert.equal((await unfinishedPick(locked.repo)).isEmpty, true);
  assert.equal(await skipPick(locked.repo, locked.sha), 'done');
  assert.equal(locked.g('rev-parse', 'HEAD'), locked.before);
});

test('cancelling puts the branch back, and skipping refuses to lose changes', async (t) => {
  const { repo, g, sha, before, pick } = start(t);
  pick(sha);
  await assert.rejects(skipPick(repo, sha), /has changes now/);
  await assert.rejects(cancelPick(repo, before), /Another cherry-pick/);
  await cancelPick(repo, sha);
  assert.deepEqual([g('rev-parse', 'HEAD'), g('status', '--porcelain'), await unfinishedPick(repo)], [before, '', null]);
});

test('of several commits, the next one that stops is shown after the first', async (t) => {
  const { repo, g, write, commit, sha, pick } = start(t);
  g('checkout', '-q', 'main'); write('a.txt', 'main again\n'); const second = commit('second'); g('checkout', '-q', 'topic');
  pick(sha, second);
  write('a.txt', 'both\n');
  assert.equal(await finishPick(repo, sha), 'next');
  assert.equal((await unfinishedPick(repo)).sha, second);
});

test('a stopped rebase is not taken for a cherry-pick', async (t) => {
  const { repo, g } = start(t);
  assert.throws(() => g('rebase', 'main'));
  assert.equal(await unfinishedPick(repo), null);
});
