'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { makeRepo } = require('./helpers');

// A stand-in for the editor: "answer" is the button of the confirmation, "undo" the one of the message after it.
let answer;
let undo;
let asked;
const shown = [];
const vscode = {
  window: {
    showWarningMessage: async (message, { detail }, ...buttons) => { asked = { message, detail, buttons }; return answer; },
    showInformationMessage: async (message, ...buttons) => { shown.push(message); return buttons.includes(undo) ? undo : undefined; },
    showErrorMessage: async (message) => { shown.push(message); },
    showQuickPick: async (items) => { asked = { items }; return undefined; },
  },
  commands: { executeCommand: async () => {} },
};
const load = Module._load;
Module._load = (name, ...rest) => (name === 'vscode' ? vscode : load(name, ...rest));
const { runAction } = require('../src/actions');

async function until(check) {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((resolve) => { setTimeout(resolve, 50); });
  assert.ok(check());
}

function start(t) {
  const made = makeRepo(t);
  const { g, write } = made;
  const commit = (file, text, message) => { write(file, text); g('add', '-A'); g('commit', '-qm', message); return g('rev-parse', 'HEAD'); };
  const first = commit('a.txt', 'base\n', 'base');
  g('checkout', '-qb', 'topic');
  const one = commit('one.txt', '1\n', 'one');
  const two = commit('two.txt', '2\n', 'two');
  const act = (name, target, button, undoButton) => { answer = button; undo = undoButton; shown.length = 0; return runAction(made.repo, name, target); };
  return { ...made, commit, first, one, two, act, log: (ref = 'HEAD') => g('log', '--format=%s', ref).split('\n') };
}

test('a commit is deleted only after you say yes, and uncommitted work stays', async (t) => {
  const { g, write, act, one, two, log } = start(t);
  g('config', 'rebase.updateRefs', 'true');
  g('branch', 'other');
  await act('deleteCommit', { sha: one });
  assert.equal(g('rev-parse', 'HEAD'), two);
  assert.match(asked.message, /Delete "one" from topic/);
  assert.match(asked.detail, /newer commit stays, but gets a new ID/);
  assert.deepEqual(asked.buttons, ['Delete Commit', 'Delete, Keep Changes']);
  write('a.txt', 'not committed\n'); write('new.txt', 'n\n');
  await act('deleteCommit', { sha: one }, 'Delete Commit');
  assert.deepEqual(log(), ['two', 'base']);
  assert.deepEqual(g('status', '--porcelain').split('\n').map((line) => line.trim()), ['M a.txt', '?? new.txt']);
  assert.equal(g('stash', 'list'), '');
  assert.equal(g('rev-parse', 'other'), two);
  assert.equal(g('branch', '--show-current'), 'topic');
});

test('the newest commit can be deleted too, and Undo brings it back', async (t) => {
  const { g, act, two, log } = start(t);
  await act('deleteCommit', { sha: two }, 'Delete Commit');
  assert.deepEqual(log(), ['one', 'base']);
  await act('createTag', { sha: two }).catch(() => {}); // nothing is typed, so nothing happens
  g('reset', '-q', '--hard', two);
  await act('deleteCommit', { sha: two }, 'Delete Commit', 'Undo');
  await until(() => shown.some((message) => message.startsWith('Undone')));
  assert.equal(g('rev-parse', 'HEAD'), two);
});

test('when newer commits need it, everything stays as it was', async (t) => {
  const { g, write, commit, act } = start(t);
  const line = commit('a.txt', 'changed\n', 'change');
  const tip = commit('a.txt', 'changed again\n', 'change again');
  write('one.txt', 'not committed\n');
  await assert.rejects(act('deleteCommit', { sha: line }, 'Delete Commit'), (error) => /Newer commits build on this one/.test(error.message) && error.files[0] === 'a.txt' && error.fix.name === 'revert');
  assert.deepEqual([g('rev-parse', 'HEAD'), g('branch', '--show-current'), g('status', '--porcelain')], [tip, 'topic', 'M one.txt']);
});

test('commits that cannot be deleted safely are refused with a reason', async (t) => {
  const { g, commit, act, first, one } = start(t);
  await assert.rejects(act('deleteCommit', { sha: first }, 'Delete Commit'), /first commit/);
  g('checkout', '-q', 'main');
  const elsewhere = commit('m.txt', 'm\n', 'main work');
  await assert.rejects(act('deleteCommit', { sha: one }, 'Delete Commit'), /not in main/);
  g('checkout', '-q', 'topic');
  await assert.rejects(act('deleteCommit', { sha: elsewhere }, 'Delete Commit'), /not in topic/);
  g('merge', '-q', '--no-edit', 'main');
  await assert.rejects(act('deleteCommit', { sha: g('rev-parse', 'HEAD') }, 'Delete Commit'), /merge commit cannot/);
  await assert.rejects(act('deleteCommit', { sha: one }, 'Delete Commit'), /newer merge commit/);
  g('checkout', '-q', '--detach');
  await assert.rejects(act('deleteCommit', { sha: one }, 'Delete Commit'), /Check out a branch/);
});

test('a commit that is on the remote comes with a warning and a safer choice', async (t) => {
  const { g, act, one, two, log } = start(t);
  const bare = makeRepo(t);
  bare.g('config', 'core.bare', 'true');
  g('remote', 'add', 'origin', bare.repo); g('push', '-q', 'origin', 'topic');
  await act('deleteCommit', { sha: one }, 'Revert Instead');
  assert.match(asked.detail, /already on the remote \(origin\/topic\)/);
  assert.deepEqual(asked.buttons, ['Delete Commit', 'Delete, Keep Changes', 'Revert Instead']);
  assert.equal(log()[0], 'Revert "one"');
  assert.equal(g('rev-parse', 'HEAD~1'), two);
});

test('a commit can go onto a branch that is only on the remote, and Undo removes the new branch', async (t) => {
  const { repo, g, write, commit, act, two, log } = start(t);
  const bare = makeRepo(t);
  bare.g('config', 'core.bare', 'true');
  g('checkout', '-qb', 'fix/far', 'main'); commit('a.txt', 'far\n', 'far work');
  g('remote', 'add', 'origin', bare.repo); g('push', '-q', 'origin', 'fix/far'); g('checkout', '-q', 'topic'); g('branch', '-qD', 'fix/far');
  const target = { sha: two, ref: 'refs/remotes/origin/fix/far' };
  const isThere = () => g('branch', '--list', 'fix/far') !== '';
  await act('pickOnto', target);
  assert.match(asked.detail, /only on the remote/);
  assert.equal(isThere(), false, 'after Cancel');
  await act('pickOnto', target, 'Cherry-Pick', 'Undo');
  await until(() => shown.some((message) => message.startsWith('Undone')) && !isThere());
  await act('pickOnto', target, 'Cherry-Pick');
  assert.deepEqual(log('fix/far'), ['two', 'far work', 'base']);
  assert.equal(g('rev-parse', '--abbrev-ref', 'fix/far@{upstream}'), 'origin/fix/far');
  assert.equal(g('branch', '--show-current'), 'topic');
  await act('pickOntoBranch', { sha: two });
  assert.deepEqual(asked.items.map(({ label }) => label), ['topic', 'fix/far', 'main']);
  g('branch', '-qD', 'fix/far');
  const clash = commit('a.txt', 'clash\n', 'clash');
  let confirmed = 0;
  const before = vscode.window.showWarningMessage;
  t.after(() => Object.defineProperty(vscode.window, 'showWarningMessage', { configurable: true, value: before }));
  Object.defineProperty(vscode.window, 'showWarningMessage', { configurable: true, value: async () => (confirmed++ ? undefined : 'Cherry-Pick') });
  await runAction(repo, 'pickOnto', { ...target, sha: clash });
  await until(() => confirmed === 2 && !isThere());
  write('a.txt', 'clash\n');
});

test('for a file that one side deleted, you choose in the graph to keep or delete it', async (t) => {
  const { repo, g, commit, act } = start(t);
  g('checkout', '-q', 'main'); g('rm', '-q', 'a.txt'); g('commit', '-qm', 'remove');
  g('checkout', '-q', 'topic'); const sha = commit('a.txt', 'changed\n', 'change'); g('checkout', '-q', 'main');
  const stop = () => assert.throws(() => g('cherry-pick', sha));
  stop();
  const target = { sha, path: 'a.txt' };
  await act('chooseVersion', target);
  assert.match(asked.detail, /main deleted this file, and the commit changed it/);
  assert.match(g('status', '--porcelain'), /^DU a.txt/m);
  fs.rmSync(path.join(repo, 'a.txt'));
  await act('chooseVersion', target, 'Keep File');
  assert.equal(g('show', ':a.txt'), 'changed');
  assert.equal(await act('finishPick', { sha }), 'Added to main.'); // there is no remote, so nothing about pushing
  g('reset', '-q', '--hard', 'HEAD~1'); g('remote', 'add', 'origin', repo); stop();
  await act('chooseVersion', target, 'Keep File');
  assert.equal(await act('finishPick', { sha }), 'Added to main. It is not pushed yet.');
  g('reset', '-q', '--hard', 'HEAD~1'); stop();
  await act('chooseVersion', target, 'Delete File');
  assert.equal(fs.existsSync(path.join(repo, 'a.txt')), false);
  assert.match(await act('finishPick', { sha }), /Nothing is left to add/);
  await assert.rejects(act('chooseVersion', { sha, path: '../outside' }, 'Delete File'), /no choice to make/);
});

test('of a file that is not text, you choose one version', async (t) => {
  const { g, commit, act } = start(t);
  g('checkout', '-q', 'main'); commit('.gitattributes', 'a.txt -merge\n', 'attributes'); commit('a.txt', 'main\n', 'main version');
  g('checkout', '-q', 'topic'); const sha = commit('a.txt', 'topic\n', 'topic version'); g('checkout', '-q', 'main');
  assert.throws(() => g('cherry-pick', sha));
  await act('chooseVersion', { sha, path: 'a.txt' }, 'Use Commit Version');
  assert.equal(g('show', ':a.txt'), 'topic');
  await act('finishPick', { sha });
  assert.equal(g('show', 'HEAD:a.txt'), 'topic');
});

test('a deleted commit can leave its changes as uncommitted work, and Undo puts it back', async (t) => {
  const { repo, g, write, commit, act, one, log } = start(t);
  const three = commit('a.txt', 'three\n', 'three');
  write('one.txt', 'mine\n'); write('new.txt', 'n\n'); g('add', 'new.txt');
  const files = () => ['a.txt', 'one.txt', 'two.txt', 'new.txt'].map((file) => fs.readFileSync(path.join(repo, file), 'utf8'));
  const before = files();
  await act('deleteCommit', { sha: one }, 'Delete, Keep Changes');
  assert.deepEqual(log(), ['three', 'two', 'base'], 'one from the middle');
  assert.deepEqual(files(), before, 'no file changed');
  assert.deepEqual(g('status', '--porcelain').split('\n'), ['A  new.txt', 'AM one.txt']);
  assert.equal(g('worktree', 'list').split('\n').length, 1);
  g('reset', '-q', '--soft', three);
  await act('deleteCommit', { sha: three }, 'Delete, Keep Changes', 'Undo');
  await until(() => shown.some((message) => message.startsWith('Undone')));
  assert.equal(g('rev-parse', 'HEAD'), three);
  assert.deepEqual(files(), before);
});

test('keeping the changes also stops when newer commits need the commit', async (t) => {
  const { g, commit, act } = start(t);
  const line = commit('a.txt', 'changed\n', 'change');
  const tip = commit('a.txt', 'changed again\n', 'change again');
  await assert.rejects(act('deleteCommit', { sha: line }, 'Delete, Keep Changes'), /Newer commits build on this one/);
  assert.deepEqual([g('rev-parse', 'HEAD'), g('status', '--porcelain'), g('worktree', 'list').split('\n').length], [tip, '', 1]);
});
