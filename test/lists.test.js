'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const lists = require('../src/lists');
const { makeRepo } = require('./helpers');

test('commits, stashes, tags, worktrees and contributors are listed', async (t) => {
  const { repo, g, write } = makeRepo(t);
  write('a.txt', 'a\n'); g('add', '.'); g('commit', '-qm', 'first');
  g('commit', '-q', '--allow-empty', '--author=Bo <bo@example.com>', '-m', 'second');
  g('tag', '-a', 'v1', '-m', 'release one', 'HEAD~1');
  write('a.txt', 'b\n'); g('stash', 'push', '-qm', 'half: done');
  const extra = `${repo}-extra`;
  t.after(() => fs.rmSync(extra, { recursive: true, force: true }));
  g('worktree', 'add', '-q', '-b', 'side', extra); fs.writeFileSync(`${extra}/new.txt`, 'n');

  const page = await lists.listCommits(repo, ['HEAD'], 1);
  assert.equal(page.hasMore, true);
  assert.deepEqual(page.commits.map((c) => [c.subject, c.author, c.refs]), [['second', 'Bo', ['main', 'side']]]);
  const byAnn = await lists.listCommits(repo, ['HEAD', '-F', '--author=<ann@example.com>'], 5);
  assert.deepEqual(byAnn.commits.map((c) => c.subject), ['first']);

  assert.deepEqual((await lists.getStashList(repo)).map((s) => [s.branch, s.message]), [['main', 'half: done']]);
  const [tag] = await lists.getTags(repo);
  assert.deepEqual([tag.name, tag.subject, tag.sha], ['v1', 'release one', g('rev-parse', 'HEAD~1')]);
  const people = await lists.getContributors(repo);
  assert.deepEqual(people.map((p) => [p.name, p.count, p.isYou]).sort(), [['Ann Lee', 1, true], ['Bo', 1, false]]);

  const state = async () => (await lists.getWorktrees(repo)).map((w) => [w.branch, w.isOpen, w.isMissing, w.changes]);
  assert.deepEqual(await state(), [['main', true, false, 0], ['side', false, false, 1]]);
  fs.rmSync(extra, { recursive: true });
  assert.deepEqual((await state())[1], ['side', false, true, 0]);
});

test('a remote address never shows a password', () => {
  assert.equal(lists.shortAddress('https://user:secret@github.com/team/app.git'), 'github.com · team/app');
  assert.equal(lists.shortAddress('git@github.com:team/app.git'), 'github.com · team/app');
  assert.equal(lists.shortAddress('/srv/app'), '/srv/app');
});

test('comparing counts both sides and lists files since the split', async (t) => {
  const { repo, g, write } = makeRepo(t);
  const commit = (name) => { write(name, name); g('add', '.'); g('commit', '-qm', name); };
  commit('base'); g('checkout', '-qb', 'task'); commit('mine-1'); commit('mine-2');
  g('checkout', '-q', 'main'); commit('theirs');
  const { ahead, behind, details } = await lists.compareRefs(repo, 'refs/heads/main', 'refs/heads/task');
  assert.deepEqual([ahead, behind], [2, 1]);
  assert.deepEqual(details.files.map((f) => f.path), ['mine-1', 'mine-2']);
  g('checkout', '-q', '--orphan', 'alone'); g('commit', '-qm', 'alone');
  await assert.rejects(lists.compareRefs(repo, 'refs/heads/main', 'refs/heads/alone'), /share no history/);
});
