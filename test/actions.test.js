'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { makeRepo } = require('./helpers');

// A stand-in for the editor: each prompt takes the next prepared answer.
let answers = [];
const answer = async () => answers.shift();
const vscode = {
  window: { showWarningMessage: answer, showInputBox: answer, showQuickPick: async (items) => { const label = await answer(); return items.find((i) => i.label === label); }, withProgress: (_, work) => work(), showInformationMessage: async () => {} },
  ProgressLocation: { Window: 10 },
};
const load = Module._load;
Module._load = (name, ...rest) => (name === 'vscode' ? vscode : load(name, ...rest));
const { runAction } = require('../src/actions');

function start(t) {
  const made = makeRepo(t);
  const { g, write } = made;
  write('a.txt', 'base\n'); g('add', '.'); g('commit', '-qm', 'base');
  g('checkout', '-qb', 'topic'); write('a.txt', 'topic\n'); g('commit', '-qam', 'topic change');
  g('checkout', '-q', 'main');
  const act = (name, target, ...prepared) => { answers = prepared; return runAction(made.repo, name, target ?? {}); };
  return { ...made, act, topic: g('rev-parse', 'topic'), base: g('rev-parse', 'main') };
}

test('you can check out a branch or commit and make a branch or tag, but not with a bad name', async (t) => {
  const { g, act, topic, base } = start(t);
  await act('checkoutRef', { ref: 'refs/heads/topic' });
  assert.equal(g('branch', '--show-current'), 'topic');
  await act('checkoutCommit', { sha: base }, 'Check Out');
  assert.equal(g('branch', '--show-current'), '');
  await act('createBranch', { sha: topic }, 'fresh/one');
  assert.equal(g('branch', '--show-current'), 'fresh/one');
  await act('createTag', { sha: base }, 'v2');
  assert.equal(g('rev-parse', 'v2'), base);
  await assert.rejects(act('createBranch', { sha: base }, 'bad name'), /not a valid branch name/);
  await assert.rejects(act('createTag', { sha: base }, '--delete'), /not a valid tag name/);
});

test('nothing changes when the user cancels', async (t) => {
  const { g, act, topic, base } = start(t);
  for (const name of ['checkoutCommit', 'cherryPick', 'revert', 'rebase', 'reset', 'createBranch', 'createTag']) await act(name, { sha: topic });
  for (const name of ['merge', 'deleteBranch']) await act(name, { ref: 'refs/heads/topic' });
  await act('reset', { sha: topic }, 'Hard');
  assert.equal(g('rev-parse', 'HEAD'), base);
  assert.equal(g('branch', '--show-current'), 'main');
  assert.equal(g('rev-parse', 'topic'), topic);
});

test('a commit dropped on a branch is added only after you say yes', async (t) => {
  const { g, act, topic, base } = start(t);
  g('branch', 'release', base);
  for (const name of ['release', 'main']) {
    await act('pickOnto', { sha: topic, ref: `refs/heads/${name}` });
    assert.equal(g('rev-parse', name), base, `${name} after Cancel`);
    await act('pickOnto', { sha: topic, ref: `refs/heads/${name}` }, 'Cherry-Pick');
    assert.equal(g('log', '-1', '--format=%s', name), 'topic change', `${name} after Cherry-Pick`);
  }
  assert.equal(g('branch', '--show-current'), 'main');
});

test('merge, cherry-pick, revert, rebase and reset leave the history and files you asked for', async (t) => {
  const { g, write, act, topic, base } = start(t);
  await act('cherryPick', { sha: topic }, 'Cherry-Pick');
  assert.equal(g('log', '-1', '--format=%s'), 'topic change');
  await act('revert', { sha: g('rev-parse', 'HEAD') }, 'Revert');
  assert.equal(g('show', 'HEAD:a.txt'), 'base');
  write('a.txt', 'keep me\n');
  await act('reset', { sha: base }, 'Mixed', 'Mixed Reset');
  assert.equal(g('rev-parse', 'HEAD'), base);
  assert.match(g('status', '--porcelain'), /M a.txt/);
  await act('reset', { sha: base }, 'Hard', 'Hard Reset');
  assert.equal(g('status', '--porcelain'), '');
  write('b.txt', 'b\n'); g('add', '.'); g('commit', '-qm', 'main work');
  await act('rebase', { sha: topic }, 'Rebase');
  assert.equal(g('rev-parse', 'HEAD~1'), topic);
  g('checkout', '-qb', 'other', base); write('c.txt', 'c\n'); g('add', '.'); g('commit', '-qm', 'other work');
  await act('merge', { ref: 'refs/heads/main' }, 'Merge');
  assert.equal(g('log', '-1', '--format=%P').split(' ').length, 2);
});

test('after a conflict you can go back to how it was, or keep it and fix it', async (t) => {
  const { g, write, act, topic } = start(t);
  write('a.txt', 'main\n'); g('commit', '-qam', 'main change');
  const before = g('rev-parse', 'HEAD');
  await act('merge', { ref: 'refs/heads/topic' }, 'Merge', 'Abort');
  await act('cherryPick', { sha: topic }, 'Cherry-Pick', 'Abort');
  await act('rebase', { sha: topic }, 'Rebase', 'Abort');
  await act('revert', { sha: g('rev-parse', 'HEAD~1') }, 'Revert', 'Abort');
  assert.equal(g('rev-parse', 'HEAD'), before);
  assert.equal(g('status', '--porcelain'), '');
  assert.equal(g('branch', '--show-current'), 'main');
  await act('merge', { ref: 'refs/heads/topic' }, 'Merge', 'Keep and Fix');
  assert.match(g('status', '--porcelain'), /^(UU|AA) a.txt/m);
});

test('deleting a branch refuses to lose unmerged work', async (t) => {
  const { g, act, topic } = start(t);
  await assert.rejects(act('deleteBranch', { ref: 'refs/heads/topic' }, 'Delete'), /not fully merged/);
  assert.equal(g('rev-parse', 'topic'), topic);
  g('merge', '-q', 'topic');
  await act('deleteBranch', { ref: 'refs/heads/topic' }, 'Delete');
  assert.equal(g('branch', '--list', 'topic'), '');
});

test('stashed work leaves your files, comes back when applied, and is gone when deleted', async (t) => {
  const { g, write, act } = start(t);
  write('a.txt', 'work\n'); write('new.txt', 'n\n');
  await act('stashSave', {}, 'my work');
  assert.equal(g('status', '--porcelain'), '');
  const sha = g('rev-parse', 'stash@{0}');
  await act('stashApply', { sha });
  assert.match(g('status', '--porcelain'), /new.txt/);
  await act('stashDrop', { sha }, 'Delete');
  assert.equal(g('stash', 'list'), '');
  await assert.rejects(act('stashDrop', { sha }, 'Delete'), /no longer exists/);
});

test('your commits reach the remote, its commits reach you, and a remote branch opens as your own', async (t) => {
  const { repo, g, write, act } = start(t);
  const bare = makeRepo(t);
  bare.g('config', 'core.bare', 'true');
  g('remote', 'add', 'origin', bare.repo);
  g('push', '-qu', 'origin', 'main', 'topic');
  write('p.txt', 'p\n'); g('add', '.'); g('commit', '-qm', 'to push');
  await act('push', {}, 'Push');
  assert.equal(bare.g('rev-parse', 'main'), g('rev-parse', 'main'));
  g('reset', '-q', '--hard', 'HEAD~1');
  await act('fetch');
  await act('pull');
  assert.equal(g('rev-parse', 'main'), bare.g('rev-parse', 'main'));
  g('branch', '-D', 'topic');
  await act('checkoutRef', { ref: 'refs/remotes/origin/topic' });
  assert.equal(g('rev-parse', '--abbrev-ref', 'topic@{upstream}'), 'origin/topic');
  await assert.rejects(runAction(repo, 'constructor', {}), /Unknown action/);
});

test('Push publishes a new branch after you say yes, and says so when there is no remote', async (t) => {
  const { g, act } = start(t);
  await assert.rejects(act('push', {}, 'Publish'), /no remote, so there is nowhere to push/);
  const [bare, fork] = [makeRepo(t), makeRepo(t)];
  for (const other of [bare, fork]) other.g('config', 'core.bare', 'true');
  g('remote', 'add', 'origin', bare.repo); g('remote', 'add', 'fork', fork.repo);
  await act('push');
  assert.equal(bare.g('branch', '--list'), '', 'after Cancel');
  assert.equal(await act('push', {}, 'Publish'), 'Published main.');
  assert.equal(bare.g('rev-parse', 'main'), g('rev-parse', 'main'));
  assert.equal(g('rev-parse', '--abbrev-ref', 'main@{upstream}'), 'origin/main');
  g('checkout', '-q', 'topic'); g('config', 'remote.pushDefault', 'fork');
  await act('push', {}, 'Publish');
  assert.deepEqual([fork.g('rev-parse', 'topic'), bare.g('branch', '--list', 'topic')], [g('rev-parse', 'topic'), '']);
});

test('commits from the tray are added without a second question, and only with real ids', async (t) => {
  const { g, write, act, topic, base } = start(t);
  g('checkout', '-q', 'topic'); write('b.txt', 'b\n'); g('add', '.'); g('commit', '-qm', 'more');
  g('branch', 'release', base);
  await act('pickOnto', { shas: [topic, g('rev-parse', 'HEAD')], ref: 'refs/heads/release', isConfirmed: true });
  assert.deepEqual(g('log', '--format=%s', 'release').split('\n'), ['more', 'topic change', 'base']);
  await assert.rejects(act('pickOnto', { shas: ['--abort'], ref: 'refs/heads/release', isConfirmed: true }), /Invalid commit id/);
});

test('another branch can be fetched, pulled and pushed while you stay on yours', async (t) => {
  const { g, write, act } = start(t);
  const [bare, theirs] = [makeRepo(t), makeRepo(t)];
  bare.g('config', 'core.bare', 'true');
  g('remote', 'add', 'origin', bare.repo); g('push', '-qu', 'origin', 'main', 'topic');
  theirs.g('remote', 'add', 'origin', bare.repo); theirs.g('fetch', '-q'); theirs.g('checkout', '-q', 'topic');
  const change = (name) => { theirs.write(name, name); theirs.g('add', '.'); theirs.g('commit', '-qm', name); theirs.g('push', '-q', 'origin', 'topic'); return theirs.g('rev-parse', 'HEAD'); };
  const first = change('one');
  const topic = { ref: 'refs/heads/topic' };
  write('a.txt', 'not committed\n');
  assert.equal(await act('fetchBranch', topic), 'Fetched topic. 1 commit to pull.');
  assert.match(await act('pullBranch', topic), /Pulled 1 commit into topic/);
  assert.deepEqual([g('rev-parse', 'topic'), g('branch', '--show-current'), g('status', '--porcelain')], [first, 'main', 'M a.txt']);
  assert.match(await act('pullBranch', topic), /already up to date/);
  assert.equal(await act('fetchBranch', { ref: 'refs/remotes/origin/topic' }), 'Fetched origin/topic.');
  const extra = `${bare.repo}-extra`;
  t.after(() => fs.rmSync(extra, { recursive: true, force: true }));
  g('worktree', 'add', '-q', extra, 'topic'); const second = change('two');
  await act('pullBranch', topic);
  assert.deepEqual([g('rev-parse', 'topic'), fs.existsSync(path.join(extra, 'two'))], [second, true]);
  g('worktree', 'remove', extra);
  g('stash', '-q'); g('checkout', '-q', 'topic'); write('mine', 'm'); g('add', '.'); g('commit', '-qm', 'mine'); g('checkout', '-q', 'main');
  await act('pushBranch', topic);
  assert.equal(bare.g('rev-parse', 'topic'), second, 'after Cancel');
  assert.equal(await act('pushBranch', topic, 'Push'), 'Pushed 1 commit of topic.');
  assert.equal(bare.g('rev-parse', 'topic'), g('rev-parse', 'topic'));
  theirs.g('pull', '-q', '--ff-only', 'origin', 'topic'); change('three'); g('checkout', '-q', 'topic'); write('four', '4'); g('add', '.'); g('commit', '-qm', 'four'); g('checkout', '-q', 'main');
  const before = g('rev-parse', 'topic');
  await assert.rejects(act('pullBranch', topic), /both have new commits/);
  assert.equal(g('rev-parse', 'topic'), before);
  g('branch', 'fresh');
  assert.equal(await act('pushBranch', { ref: 'refs/heads/fresh' }, 'Publish'), 'Published fresh.');
});

test('you can pull only the older part of what waits', async (t) => {
  const { repo, g, write, act, base } = start(t);
  const add = (name) => { write(name, name); g('add', '.'); g('commit', '-qm', name); return g('rev-parse', 'HEAD'); };
  const [one, two, three] = ['one', 'two', 'three'].map(add);
  g('remote', 'add', 'origin', repo);
  g('update-ref', 'refs/remotes/origin/main', three); g('reset', '-q', '--hard', base); g('branch', '-q', '--set-upstream-to=origin/main');
  assert.equal(await act('pullTo', { sha: one }), 'Pulled 1 commit. 2 still to pull.');
  assert.equal(g('rev-parse', 'HEAD'), one);
  await assert.rejects(act('pullTo', { sha: g('rev-parse', 'topic') }), /not on the remote copy/);
  write('two', 'in the way'); // not in Git, and the next commit brings the same file
  await assert.rejects(act('pullTo', { sha: two }));
  assert.equal(g('rev-parse', 'HEAD'), one, 'nothing moved');
  fs.rmSync(path.join(repo, 'two'));
  write('a.txt', 'my work\n');
  assert.equal(await act('pullTo', { sha: three, keepWork: true }), 'Pulled 2 commits. Your changes are back.');
  assert.equal(g('rev-parse', 'HEAD'), three);
  assert.equal(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8'), 'my work\n');
});
