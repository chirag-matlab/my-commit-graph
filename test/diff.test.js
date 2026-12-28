'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const git = require('../src/git');
const { parseDiff, MAX_LINES } = require('../src/diff');
const { makeRepo } = require('./helpers');

const outline = ({ lines }) => lines.map(({ kind, old, now, text }) => [kind, old, now, text]);
const find = async (repo, sha, name) => {
  const { base, files } = await git.getDetails(repo, sha);
  return git.fileDiff(repo, { base, sha, file: files.find((file) => file.path === name) });
};

test('a changed file gives its lines with old and new numbers', async (t) => {
  const { repo, g, write } = makeRepo(t);
  write('[id].js', 'one\n-- two\nthree\n');
  write('i.js', 'other\n');
  g('add', '.');
  g('commit', '-qm', 'first');
  write('[id].js', 'one\n++ 2\nthree\nfour');
  write('i.js', 'other changed\n');
  g('commit', '-qam', 'second');

  const diff = await find(repo, g('rev-parse', 'HEAD'), '[id].js');

  assert.deepEqual(outline(diff), [
    ['@', undefined, undefined, ''], [' ', 1, 1, 'one'], ['-', 2, undefined, '-- two'], ['+', undefined, 2, '++ 2'],
    [' ', 3, 3, 'three'], ['+', undefined, 4, 'four'], ['\\', undefined, undefined, 'No newline at end of file'],
  ]);
});

test('uncommitted work shows edited, staged, untracked, renamed and deleted files', async (t) => {
  const { repo, g, write } = makeRepo(t);
  for (const name of ['edit.txt', 'old.txt', 'gone.txt']) write(name, `${name}\nsame\nsame too\nand this\n`);
  g('add', '.');
  g('commit', '-qm', 'first');
  write('edit.txt', 'changed\nsame\nsame too\nand this\n');
  g('mv', 'old.txt', 'new.txt');
  g('rm', '-q', 'gone.txt');
  write('staged.txt', 'staged\n');
  g('add', 'staged.txt');
  write('untracked.txt', 'fresh\n');

  const kinds = async (name) => (await find(repo, git.WIP, name)).lines.map((line) => line.kind).join('');

  assert.equal(await kinds('edit.txt'), '@-+   ');
  assert.equal(await kinds('new.txt'), '');
  assert.equal(await kinds('gone.txt'), '@----');
  assert.equal(await kinds('staged.txt'), '@+');
  assert.equal(await kinds('untracked.txt'), '@+');
});

test('works before the first commit, and in the first commit', async (t) => {
  const { repo, g, write } = makeRepo(t);
  write('a.txt', 'a\n');
  g('add', '.');
  assert.deepEqual(outline(await find(repo, git.WIP, 'a.txt')).at(-1), ['+', undefined, 1, 'a']);
  g('commit', '-qm', 'first');
  assert.deepEqual(outline(await find(repo, g('rev-parse', 'HEAD'), 'a.txt')).at(-1), ['+', undefined, 1, 'a']);
});

test('binary files are named as binary, and very long diffs are cut', async (t) => {
  const { repo, g, write } = makeRepo(t);
  write('a.bin', Buffer.from([0, 1, 2]));
  write('long.txt', 'x\n'.repeat(MAX_LINES + 10));
  g('add', '.');
  g('commit', '-qm', 'first');
  const sha = g('rev-parse', 'HEAD');

  assert.deepEqual(await find(repo, sha, 'a.bin'), { lines: [], isBinary: true, isCut: false });
  const long = await find(repo, sha, 'long.txt');
  assert.equal(long.lines.length, MAX_LINES);
  assert.equal(long.isCut, true);
  assert.equal(parseDiff('').isCut, false);
});

test('paths outside the repository and bad commit ids are refused', async (t) => {
  const { repo, g, write } = makeRepo(t);
  write('a.txt', 'a\n');
  g('add', '.');
  g('commit', '-qm', 'first');
  const base = g('rev-parse', 'HEAD');
  const file = { path: '../x', oldPath: '../x', status: 'A' };
  await assert.rejects(git.fileDiff(repo, { base, sha: git.WIP, file }), /outside/);
  await assert.rejects(git.fileDiff(repo, { base, sha: '--output=x', file }), /Invalid commit id/);
});
