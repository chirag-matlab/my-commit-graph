import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// media/ holds browser modules without a package of their own, so load this one from its text.
const source = readFileSync(new URL('../media/files.js', import.meta.url), 'utf8');
const { fileTree, countFiles } = await import(`data:text/javascript,${encodeURIComponent(source)}`);

test('files are put in folders, and folders with one child are joined', () => {
  const tree = fileTree(['app/api/v1/a.js', 'app/api/v1/jobs/b.js', 'app/api/v1/jobs/c.js', 'README.md', 'lib/x/y/d.js'].map((path) => ({ path })));
  const outline = (folder) => [folder.name, folder.folders.map(outline), folder.files.map((f) => f.path)];
  assert.deepEqual(outline(tree), ['', [
    ['app/api/v1', [['jobs', [], ['app/api/v1/jobs/b.js', 'app/api/v1/jobs/c.js']]], ['app/api/v1/a.js']],
    ['lib/x/y', [], ['lib/x/y/d.js']],
  ], ['README.md']]);
  assert.equal(countFiles(tree), 5);
  assert.deepEqual(outline(fileTree([{ path: 'only/deep/e.js' }])), ['', [['only/deep', [], ['only/deep/e.js']]], []]);
});
