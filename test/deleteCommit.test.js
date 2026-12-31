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
let where; // the choice in a list, by its first words
let offered;
const shown = [];
const vscode = {
  window: {
    showWarningMessage: async (message, { detail }, ...buttons) => { asked = { message, detail, buttons }; return answer; },
    showInformationMessage: async (message, ...buttons) => { shown.push(message); return buttons.includes(undo) ? undo : undefined; },
    withProgress: (options, work) => work(),
    showErrorMessage: async (message) => { shown.push(message); },
    showQuickPick: async (items) => { asked = { items }; offered = items.map(({ label }) => label); return where && items.find(({ label }) => label.startsWith(where)); },
  },
  commands: { executeCommand: async () => {} },
  ProgressLocation: { Window: 10 },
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
  const act = (name, target, button, undoButton) => { answer = button; undo = undoButton; where = undefined; offered = undefined; shown.length = 0; return runAction(made.repo, name, target); };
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

/** The same start, with a remote that has the branch, and somebody else who can push to it. */
function startShared(t) {
  const made = start(t);
  const bare = makeRepo(t);
  bare.g('config', 'core.bare', 'true');
  made.g('remote', 'add', 'origin', bare.repo);
  made.g('push', '-q', '-u', 'origin', 'topic', 'main');
  const act = (place, target, button, undoButton) => { const work = () => made.act('deleteCommit', target, button, undoButton); const running = work(); where = place; return running; };
  return { ...made, act, bare, there: (branch = 'topic') => bare.g('log', '--format=%s', branch).split('\n') };
}
const both = 'From topic and origin/topic';

test('a pushed commit can be deleted here and on the remote, and Undo brings it back in both', async (t) => {
  const { g, write, act, there, two, log } = startShared(t);
  write('a.txt', 'not committed\n');
  await act(both, { sha: two }, 'Delete Commit');
  assert.deepEqual(offered, [both, 'From topic only', 'Revert instead']);
  assert.match(asked.message, /Delete "two" from topic and origin\/topic/);
  assert.deepEqual(asked.buttons, ['Delete Commit', 'Delete, Keep Changes']);
  assert.deepEqual([log(), there()], [['one', 'base'], ['one', 'base']]);
  assert.equal(g('rev-parse', 'HEAD'), g('rev-parse', 'origin/topic'));
  assert.equal(g('status', '--porcelain'), 'M a.txt');
  g('reset', '-q', '--keep', two); g('push', '-q', 'origin', 'topic');
  await act(both, { sha: two }, 'Delete Commit', 'Undo');
  await until(() => shown.some((message) => message.startsWith('Undone')));
  assert.deepEqual([log(), there()], [['two', 'one', 'base'], ['two', 'one', 'base']]);
});

test('"only" leaves the remote alone, and closing the list changes nothing', async (t) => {
  const { act, there, two, log } = startShared(t);
  await act(undefined, { sha: two }, 'Delete Commit');
  assert.deepEqual(log(), ['two', 'one', 'base']);
  await act('From topic only', { sha: two }, 'Delete Commit');
  assert.deepEqual([log(), there()], [['one', 'base'], ['two', 'one', 'base']]);
});

test('commits that are not pushed yet stay on this computer when an older one is deleted in both places', async (t) => {
  const { g, commit, act, there, one, log } = startShared(t);
  commit('three.txt', '3\n', 'three');
  await act(both, { sha: one }, 'Delete Commit');
  assert.deepEqual([log(), there()], [['three', 'two', 'base'], ['two', 'base']]);
  assert.equal(g('rev-list', '--count', 'origin/topic..topic'), '1');
  assert.equal(g('rev-list', '--count', 'topic..origin/topic'), '0');
  assert.equal(g('branch', '--show-current'), 'topic');
});

test('changes can stay here while the commit goes in both places', async (t) => {
  const { g, act, there, two, log } = startShared(t);
  await act(both, { sha: two }, 'Delete, Keep Changes');
  assert.deepEqual([log(), there(), g('status', '--porcelain')], [['one', 'base'], ['one', 'base'], 'A  two.txt']);
});

test('nothing is deleted anywhere when somebody pushed in the meantime, or the remote refuses', async (t) => {
  const { repo, g, act, bare, there, one, two, log } = startShared(t);
  const { explain } = require('../src/errors');
  const newer = bare.g('commit-tree', `${two}^{tree}`, '-p', two, '-m', 'their work');
  bare.g('update-ref', 'refs/heads/topic', newer);
  await assert.rejects(act(both, { sha: two }, 'Delete Commit'), (error) => /Someone pushed/.test(explain(error, { name: 'deleteCommit' }).title));
  assert.deepEqual([log(), there()[0]], [['two', 'one', 'base'], 'their work']);
  g('fetch', '-q');
  await act('From topic only', { sha: one });
  assert.deepEqual(offered, ['From topic only', 'Revert instead'], 'our copy knows of their work now');
  bare.g('update-ref', 'refs/heads/topic', two); g('fetch', '-q');
  bare.g('config', 'receive.denyNonFastForwards', 'true');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'not committed\n');
  await assert.rejects(act(both, { sha: two }, 'Delete Commit'), (error) => /remote refused/.test(explain(error, { name: 'deleteCommit' }).title));
  assert.deepEqual([log(), there(), g('status', '--porcelain'), g('stash', 'list')], [['two', 'one', 'base'], ['two', 'one', 'base'], 'M a.txt', '']);
});

test('on a main branch the safe choice comes first', async (t) => {
  const { g, commit, act } = startShared(t);
  g('checkout', '-q', 'main'); const sha = commit('m.txt', 'm\n', 'main work'); g('push', '-q', 'origin', 'main');
  await act(undefined, { sha });
  assert.deepEqual(offered, ['Revert instead', 'From main and origin/main', 'From main only']);
});

test('the newest commit of another branch can be deleted while you stay on yours', async (t) => {
  const { g, write, act, there, two, log } = startShared(t);
  const ref = 'refs/heads/topic';
  g('checkout', '-q', 'main'); write('a.txt', 'not committed\n');
  const same = () => assert.deepEqual([g('branch', '--show-current'), g('status', '--porcelain'), g('worktree', 'list').split('\n').length], ['main', 'M a.txt', 1]);
  await act('Revert instead', { sha: two, ref });
  assert.deepEqual([log('topic')[0], log('main')], ['Revert "two"', ['base']]); same();
  g('update-ref', ref, two);
  await act(both, { sha: two, ref }, 'Delete Commit');
  assert.deepEqual(asked.buttons, ['Delete Commit']);
  assert.deepEqual([log('topic'), there()], [['one', 'base'], ['one', 'base']]); same();
  await assert.rejects(act('From', { sha: g('rev-parse', 'main'), ref }, 'Delete Commit'), /newest commit of topic/);
  g('update-ref', ref, two);
  await act('From topic only', { sha: two, ref }, 'Delete Commit', 'Undo');
  await until(() => shown.some((message) => message.startsWith('Undone')));
  assert.equal(g('rev-parse', 'topic'), two); same();
});

test('a branch that is open in another folder gets its files along', async (t) => {
  const { repo, g, act, two } = startShared(t);
  const other = `${repo}-topic`;
  t.after(() => fs.rmSync(other, { recursive: true, force: true }));
  g('checkout', '-q', 'main'); g('worktree', 'add', '-q', other, 'topic');
  fs.writeFileSync(path.join(other, 'one.txt'), 'mine\n');
  await act('From topic only', { sha: two, ref: 'refs/heads/topic' }, 'Delete Commit');
  assert.deepEqual([fs.existsSync(path.join(other, 'two.txt')), fs.readFileSync(path.join(other, 'one.txt'), 'utf8')], [false, 'mine\n']);
});
