'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { layout } = require('../src/lanes');
const git = require('../src/git');
const { makeRepo } = require('./helpers');

function assertLinesConnect(rows) {
  for (let i = 0; i < rows.length - 1; i++) {
    const leaving = [...new Set([...rows[i].down, ...rows[i].pass].map(([lane]) => lane))].sort();
    const entering = [...new Set([...rows[i + 1].up, ...rows[i + 1].pass].map(([lane]) => lane))].sort();
    assert.deepEqual(entering, leaving, `lines break between rows ${i} and ${i + 1}`);
  }
}

test('a history without branches is drawn as one straight line', () => {
  const rows = layout([{ sha: 'c', parents: ['b'] }, { sha: 'b', parents: ['a'] }, { sha: 'a', parents: [] }]);
  assert.deepEqual(rows.map((r) => r.lane), [0, 0, 0]);
  assert.deepEqual(rows[2].down, []);
});

test('a merged branch has its own line, which ends at the commit it started from', () => {
  const rows = layout([
    { sha: 'm', parents: ['x', 'y'] }, { sha: 'y', parents: ['r'] }, { sha: 'x', parents: ['r'] }, { sha: 'r', parents: [] },
  ]);
  assert.deepEqual(rows.map((r) => r.lane), [0, 1, 0, 0]);
  assert.deepEqual(rows[3].up.map(([lane]) => lane), [0, 1]);
});

test('the main branch keeps the first lane, and newer branches grow out of it', () => {
  const rows = layout([
    { sha: 'c3', parents: ['x'] }, { sha: 'c2', parents: ['m1'] }, { sha: 'x', parents: ['root'] },
    { sha: 'main', parents: ['m1'] }, { sha: 'm1', parents: ['root'] }, { sha: 'root', parents: [] },
  ], 'main');
  assert.deepEqual(rows.map((r) => r.lane), [1, 2, 1, 0, 0, 0]);
  assert.deepEqual(rows[0].pass, [], 'nothing is drawn above the newest commit of main');
  assert.deepEqual(rows[3].up, []);
  assertLinesConnect(rows);
  const merged = layout([{ sha: 'top', parents: ['a', 'main'] }, { sha: 'a', parents: ['main'] }, { sha: 'main', parents: [] }], 'main');
  assert.deepEqual(merged.map((r) => r.lane), [1, 1, 0]);
  assertLinesConnect(merged);
});

test('lines never have a gap, whatever the history looks like', () => {
  let seed = 7;
  const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
  for (let round = 0; round < 200; round++) {
    const size = 40;
    const commits = Array.from({ length: size }, (_, i) => {
      const left = size - i - 1;
      const count = Math.min(left, random(4));
      const parents = new Set(Array.from({ length: count }, () => `c${i + 1 + random(Math.min(left, 8))}`));
      return { sha: `c${i}`, parents: [...parents] };
    });
    assertLinesConnect(layout(commits));
    assertLinesConnect(layout(commits, `c${random(size)}`));
  }
});

test('an empty repository loads without an error', async (t) => {
  const { repo } = makeRepo(t);
  const graph = await git.loadGraph(repo);
  assert.deepEqual(graph.rows, []);
});

/** main: "first commit", "add c", then a merge of feature/x, which renames a file. Plus a tag, a stash and unsaved work. */
function makeProject(t) {
  const made = makeRepo(t);
  const { g, write } = made;
  write('a b.txt', 'one\ntwo\nthree\n');
  g('add', '.'); g('commit', '-qm', 'first commit');
  const root = g('rev-parse', 'HEAD');
  g('checkout', '-qb', 'feature/x');
  g('mv', 'a b.txt', 'ü.txt'); g('commit', '-qm', 'rename the file');
  const rename = g('rev-parse', 'HEAD');
  g('checkout', '-q', 'main');
  write('c.txt', 'needle\n'); g('add', '.'); g('commit', '-qm', 'add c');
  const addC = g('rev-parse', 'HEAD');
  g('merge', '-q', '--no-ff', '-m', 'merge feature', 'feature/x');
  g('tag', '-a', 'v1', '-m', 'v1');
  write('c.txt', 'stashed\n'); write('new.txt', 'n\n'); g('stash', 'push', '-qu', '-m', 'my stash');
  write('c.txt', 'changed\n'); write('untracked.txt', 'u\n');
  return { ...made, root, rename, addC };
}

test('the graph shows unsaved work first, then commits and one row for each stash', async (t) => {
  const { repo } = makeProject(t);
  const graph = await git.loadGraph(repo);
  assertLinesConnect(graph.rows);
  assert.equal(graph.rows[0].sha, git.WIP);
  assert.match(graph.rows[0].subject, /2 files/);
  assert.equal(graph.rows.filter((r) => r.stash).length, 1);
  assert.equal(graph.rows.length, 6, 'the hidden stash commits must not show');
  assert.equal(graph.head.branch, 'main');
  assert.deepEqual(graph.refs.filter((r) => r.current).map((r) => r.name), ['main']);
  assert.equal(graph.refs.find((r) => r.kind === 'tag').sha, graph.head.sha);
});

test('a commit shows its files, with renames and line counts, and so do two compared commits', async (t) => {
  const { repo, g, write, root, rename } = makeProject(t);
  const filesOf = async (sha) => (await git.getDetails(repo, sha)).files;
  assert.deepEqual(await filesOf(rename), [{ path: 'ü.txt', oldPath: 'a b.txt', status: 'R', added: 0, deleted: 0 }]);
  assert.deepEqual(await filesOf(root), [{ path: 'a b.txt', oldPath: 'a b.txt', status: 'A', added: 3, deleted: 0 }]);
  assert.equal((await git.getStats(repo, [root]))[root].added, 3);
  assert.equal(await git.fileAt(repo, root, 'a b.txt'), 'one\ntwo\nthree\n');
  write('bin', '\0\x01'); g('add', 'bin'); g('commit', '-qm', 'binary');
  const compared = await git.compare(repo, root, g('rev-parse', 'HEAD'));
  assert.deepEqual(compared.files.map((f) => [f.path, f.status, f.added]), [['bin', 'A', null], ['c.txt', 'A', 1], ['ü.txt', 'R', 0]]);
});

test('search finds commits by text, commit ID, author, file and changed code, alone or together', async (t) => {
  const { repo, root, rename, addC } = makeProject(t);
  const find = (query) => git.search(repo, { query });
  assert.deepEqual(await find('RENAME'), [rename]);
  assert.deepEqual(await find(root.slice(0, 7)), [root]);
  assert.deepEqual(await find('file:C.txt author:ann change:needle'), [addC]);
  assert.deepEqual(await find('author:"Ann Lee" add file:c.txt'), [addC]);
  assert.deepEqual(await find('author:"Bo Ray" add'), []);
});

test('one branch loads page by page, and names that are not branches or commits are refused', async (t) => {
  const { repo } = makeProject(t);
  const page = await git.loadGraph(repo, { filter: 'refs/heads/feature/x', limit: 1 });
  assert.equal(page.hasMore, true);
  assert.equal(page.rows.length, 1);
  assert.equal((await git.loadGraph(repo, { filter: '--output=/tmp/x' })).filter, 'all');
  await assert.rejects(git.search(repo, { filter: '--output=/tmp/x', query: 'x' }), /no longer exists/);
  await assert.rejects(git.getDetails(repo, '--output=x'), /Invalid commit id/);
});

test('a commit written long ago and rebased today shows when it was added', async (t) => {
  const { repo, g, write } = makeRepo(t);
  write('a', 'a'); g('add', '.'); g('commit', '-qm', 'old work', '--date=1600000000 +0000');
  const [row] = (await git.loadGraph(repo)).rows;
  assert.equal(row.time, Number(g('show', '-s', '--format=%ct')));
  assert.equal(row.written, 1600000000);
});

test('for a branch without a remote copy, the commits that are on no remote are counted', async (t) => {
  const { repo, g } = makeRepo(t);
  const count = async () => (await git.loadGraph(repo)).head.unpublished;
  g('commit', '-q', '--allow-empty', '-m', 'one');
  assert.equal(await count(), 0); // there is no remote to push to
  g('update-ref', 'refs/remotes/origin/main', 'HEAD');
  g('config', 'remote.origin.url', repo); g('config', 'remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*');
  g('checkout', '-qb', 'topic');
  assert.equal(await count(), 0);
  g('commit', '-q', '--allow-empty', '-m', 'two'); g('commit', '-q', '--allow-empty', '-m', 'three');
  assert.equal(await count(), 2);
  g('branch', '-q', '--set-upstream-to=origin/main');
  assert.equal(await count(), 0); // Git counts this one itself
});
