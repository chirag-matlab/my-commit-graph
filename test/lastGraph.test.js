'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readLast, keepLast } = require('../src/lastGraph');

test('the last graph comes back only for the same view, and a damaged file is ignored', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'commit-graph-last-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const context = { storageUri: { fsPath: path.join(dir, 'new') } };
  assert.equal(await readLast(context, 'a'), null);
  await keepLast(context, 'a', { graph: 1 });
  assert.deepEqual(await readLast(context, 'a'), { graph: 1 });
  assert.equal(await readLast(context, 'b'), null);
  fs.writeFileSync(path.join(dir, 'new', 'last-graph.json'), '{"key":"a","da');
  assert.equal(await readLast(context, 'a'), null);
  await keepLast({}, 'a', {}); // a window without a folder
  assert.equal(await readLast({}, 'a'), null);
});
