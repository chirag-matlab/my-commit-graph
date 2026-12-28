'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { blameLine, explainLine } = require('../src/line');
const { makeRepo } = require('./helpers');

test('a line knows its commit, its earlier text, and unsaved edits', async (t) => {
  const { repo, g, write } = makeRepo(t);
  write('a.js', 'one\ntwo\nthree\n'); g('add', '.'); g('commit', '-qm', 'first');
  write('a.js', 'zero\none\nTWO\nthree\n'); g('commit', '-qam', 'shout\n\nBecause it matters.');
  g('mv', 'a.js', 'b.js'); g('commit', '-qm', 'rename');
  const file = path.join(repo, 'b.js');

  const two = await blameLine(repo, file, 3);
  assert.deepEqual([two.author, two.summary, two.path, two.sha, two.previous], ['Ann Lee', 'shout', 'a.js', g('rev-parse', 'HEAD~1'), g('rev-parse', 'HEAD~2')]);
  assert.deepEqual(await explainLine(repo, two), { message: 'shout\n\nBecause it matters.', change: ['-two', '+TWO'] });
  assert.deepEqual((await explainLine(repo, await blameLine(repo, file, 1))).change, ['+zero']);
  const three = await blameLine(repo, file, 4);
  assert.deepEqual([three.summary, three.previous], ['first', undefined]);

  const contents = 'new line\nzero\none\nTWO\nthree\n';
  assert.deepEqual(await blameLine(repo, file, 1, { contents }), { isUncommitted: true });
  assert.equal((await blameLine(repo, file, 4, { contents })).summary, 'shout');
  write('untracked.js', 'x\n');
  await assert.rejects(blameLine(repo, path.join(repo, 'untracked.js'), 1), /no such path/);
});
