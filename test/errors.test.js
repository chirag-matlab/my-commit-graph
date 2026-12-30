'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { makeRepo } = require('./helpers');

let answers = [];
let opened = [];
const answer = async () => answers.shift();
const vscode = {
  window: { showWarningMessage: answer, showInputBox: answer, showQuickPick: answer, withProgress: (_, work) => work(), showInformationMessage: async () => {} },
  commands: { executeCommand: async (name) => { opened.push(name); } }, ProgressLocation: { Window: 10 },
};
const load = Module._load;
Module._load = (name, ...rest) => (name === 'vscode' ? vscode : load(name, ...rest));
const { runAction } = require('../src/actions');
const { explain, inOneLine } = require('../src/errors');

/** Do what the graph does: run an action, and give back how its error is explained. */
async function attempt(repo, name, target = {}, ...prepared) {
  answers = prepared;
  return runAction(repo, name, target).then(() => null, (error) => explain(error, { ...target, name }));
}

/** My repository, and a colleague who pushed a change of a.txt. */
function start(t) {
  const [remote, mine, theirs] = [makeRepo(t), makeRepo(t), makeRepo(t)];
  remote.g('config', 'core.bare', 'true');
  mine.write('a.txt', '1\n2\n3\n4\n5\n6\n7\n8\n'); mine.write('b.txt', 'b\n'); mine.g('add', '.'); mine.g('commit', '-qm', 'base');
  mine.g('remote', 'add', 'origin', remote.repo); mine.g('push', '-qu', 'origin', 'main');
  theirs.g('remote', 'add', 'origin', remote.repo); theirs.g('fetch', '-q'); theirs.g('reset', '-q', '--hard', 'origin/main'); theirs.g('branch', '-q', '-u', 'origin/main');
  theirs.write('a.txt', 'theirs\n2\n3\n4\n5\n6\n7\n8\n'); theirs.g('commit', '-qam', 'theirs'); theirs.g('push', '-q', 'origin', 'main');
  const read = (name) => fs.readFileSync(path.join(mine.repo, name), 'utf8');
  return { ...mine, read, remote, tip: theirs.g('rev-parse', 'HEAD') };
}

test('a pull that would overwrite your changes names the files, and can bring the changes along', async (t) => {
  const { repo, g, write, read, tip } = start(t);
  write('a.txt', '1\n2\n3\n4\n5\n6\n7\nmine\n'); write('b.txt', 'staged\n'); g('add', 'b.txt');
  const problem = await attempt(repo, 'pull');
  assert.deepEqual([problem.files, problem.fix.label], [['a.txt'], 'Stash, Pull and Restore']);
  assert.equal(await attempt(repo, problem.fix.name, problem.fix), null);
  assert.equal(g('rev-parse', 'HEAD'), tip);
  assert.equal(read('a.txt'), 'theirs\n2\n3\n4\n5\n6\n7\nmine\n');
  assert.equal(g('diff', '--cached', '--name-only'), 'b.txt', 'what was staged is still staged');
  assert.equal(g('stash', 'list'), '');
});

test('changes that conflict after a pull stay in the stash', async (t) => {
  const { repo, g, write, tip } = start(t);
  write('a.txt', 'mine\n2\n3\n4\n5\n6\n7\n8\n');
  const { fix } = await attempt(repo, 'pull');
  const problem = await attempt(repo, fix.name, fix);
  assert.match(problem.title, /conflict/);
  assert.equal(g('rev-parse', 'HEAD'), tip);
  assert.match(g('show', 'stash@{0}:a.txt'), /^mine/);
  opened = [];
  await attempt(repo, problem.fix.name, problem.fix);
  assert.deepEqual(opened, ['workbench.view.scm']);
  assert.equal((await attempt(repo, 'pull')).title, 'An earlier merge or rebase is not finished');
});

test('your changes come back when the pull itself fails', async (t) => {
  const { repo, g, write, read } = start(t);
  write('b.txt', 'my commit\n'); g('commit', '-qam', 'mine');
  write('b.txt', 'work\n');
  const problem = await attempt(repo, 'pull', { keepWork: true });
  assert.match(problem.title, /both have new commits/);
  assert.equal(read('b.txt'), 'work\n');
  assert.equal(g('stash', 'list'), '');
});

test('push and pull lead you out when both sides have commits', async (t) => {
  const { repo, g, write, remote } = start(t);
  write('b.txt', 'mine\n'); g('commit', '-qam', 'mine');
  const push = await attempt(repo, 'push', {}, 'Push');
  assert.equal(push.fix.label, 'Pull');
  const pull = await attempt(repo, push.fix.name, push.fix);
  assert.equal(await attempt(repo, pull.fix.name, pull.fix, 'Merge'), null);
  assert.equal(await attempt(repo, 'push', {}, 'Push'), null);
  assert.equal(remote.g('rev-parse', 'main'), g('rev-parse', 'HEAD'));
});

test('a branch that the remote does not have can be published', async (t) => {
  const { repo, g, remote } = start(t);
  g('checkout', '-qb', 'new');
  assert.match((await attempt(repo, 'pull')).title, /not connected/);
  const { fix } = await attempt(repo, 'push', {}, 'Push');
  assert.equal(await attempt(repo, fix.name, fix), null);
  assert.equal(remote.g('rev-parse', 'new'), g('rev-parse', 'HEAD'));
  assert.equal(g('rev-parse', '--abbrev-ref', '@{upstream}'), 'origin/new');
});

test('switching can bring your changes along, but never replaces a new file', async (t) => {
  const { repo, g, write, read } = start(t);
  g('checkout', '-qb', 'side'); write('a.txt', 'side\n2\n3\n4\n5\n6\n7\n8\n'); write('new.txt', 'side\n'); g('add', '.'); g('commit', '-qm', 'side'); g('checkout', '-q', 'main');
  const ref = 'refs/heads/side';
  write('new.txt', 'mine\n');
  const blocked = await attempt(repo, 'checkoutRef', { ref });
  assert.deepEqual([blocked.files, blocked.fix], [['new.txt'], undefined]);
  fs.rmSync(path.join(repo, 'new.txt')); write('a.txt', '1\n2\n3\n4\n5\n6\n7\nmine\n');
  const { fix } = await attempt(repo, 'checkoutRef', { ref });
  assert.equal(await attempt(repo, fix.name, fix), null);
  assert.equal(g('branch', '--show-current'), 'side');
  assert.equal(read('a.txt'), 'side\n2\n3\n4\n5\n6\n7\nmine\n');
});

test('other messages of Git get plain words, and unknown ones keep their own', () => {
  const git = (message) => explain(Object.assign(new Error(message), { isGit: true }));
  assert.match(git("fatal: unable to access 'https://ann:secret@x.test/a.git/': The requested URL returned error: 403").title, /did not let you in/);
  assert.doesNotMatch(git("fatal: unable to access 'https://ann:secret@x.test/a.git/': The requested URL returned error: 403").raw, /secret/);
  assert.match(git("fatal: unable to access 'https://x.test/a.git/': Could not resolve host: x.test").title, /cannot be reached/);
  assert.match(git("fatal: Unable to create '/r/.git/index.lock': File exists.").title, /still running/);
  assert.match(git(' ! [remote rejected] main -> main (protected branch hook declined)').title, /refused/);
  assert.equal(git("fatal: 'side' is already checked out at '/r/two'").text, '/r/two');
  const unknown = git('hint: something\nfatal: a new kind of problem');
  assert.deepEqual([unknown.title, unknown.text], ['Git could not do this', 'a new kind of problem']);
  assert.equal(inOneLine(new Error('That stash no longer exists.')), 'That stash no longer exists.');
});

test('every action says what it did, and says nothing when you cancel', async (t) => {
  const { repo, g, write } = start(t);
  const run = async (name, target = {}, ...prepared) => { answers = prepared; return runAction(repo, name, target); };
  assert.equal(await run('fetch'), 'Fetched. 1 commit to pull.');
  assert.equal(await run('pull'), 'Pulled 1 commit.');
  assert.equal(await run('pull'), 'Already up to date.');
  assert.equal(await run('push', {}, 'Push'), 'There was nothing to push.');
  assert.equal(await run('push'), undefined);
  const sha = g('rev-parse', 'HEAD');
  assert.equal(await run('createBranch', { sha }, 'side'), 'Created side and switched to it.');
  write('b.txt', 'side\n'); g('commit', '-qam', 'side');
  assert.equal(await run('checkoutRef', { ref: 'refs/heads/main' }), 'Switched to main.');
  assert.equal(await run('merge', { ref: 'refs/heads/side' }, 'Merge'), 'Merged side.');
  assert.equal(await run('merge', { ref: 'refs/heads/side' }, 'Merge'), 'side was already merged.');
  assert.equal(await run('push', {}, 'Push'), 'Pushed 1 commit.');
  assert.equal(await run('deleteBranch', { ref: 'refs/heads/side' }, 'Delete'), 'Deleted side.');
  assert.equal(await run('stashSave', {}, ''), 'There is nothing to stash.');
  write('b.txt', 'work\n');
  assert.equal(await run('stashSave', {}, ''), 'Stashed your changes.');
});
