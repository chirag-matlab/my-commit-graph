'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { findRepos } = require('../src/repos');
const { makeRepo } = require('./helpers');

test('finds the repository around a folder and the ones inside it, once each', async (t) => {
  const { repo } = makeRepo(t);
  for (const dir of ['app/.git', 'group/api/.git', 'node_modules/dep/.git', 'a/b/too-deep/.git', 'plain']) {
    fs.mkdirSync(path.join(repo, dir), { recursive: true });
  }
  const names = (roots) => roots.map((root) => path.relative(repo, root)).sort();
  assert.deepEqual(names(await findRepos([repo], [repo, '/gone/repo'])), ['', 'app', path.join('group', 'api')]);
  assert.deepEqual(names(await findRepos([path.join(repo, 'plain')])), ['']);
  assert.deepEqual(await findRepos([]), []);
});
