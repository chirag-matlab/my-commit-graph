'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const git = require('../src/git');
const { makeRepo } = require('./helpers');

function makeProject(t) {
  const made = makeRepo(t);
  for (const folder of ['app/ui', 'app/[id]', 'other']) fs.mkdirSync(path.join(made.repo, folder), { recursive: true });
  made.write('.gitignore', 'build\n');
  for (const name of ['app/same.js', 'app/edit.js', 'app/gone.js', 'app/ui/old.js', 'app/[id]/page.js', 'other/x.js']) made.write(name, `${name}\nline two\nline three\nline four\n`);
  made.g('add', '.');
  made.g('commit', '-qm', 'first');
  return { ...made, base: made.g('rev-parse', 'HEAD') };
}
const outline = (files) => files.map((file) => [file.path, file.status]);

test('a folder is compared with a commit, including work that is not committed or tracked', async (t) => {
  const { repo, g, write, base } = makeProject(t);
  write('app/edit.js', 'committed\n');
  g('commit', '-qam', 'second');
  g('mv', 'app/ui/old.js', 'app/ui/new.js');
  fs.rmSync(path.join(repo, 'app/gone.js'));
  write('app/fresh.js', 'fresh\n');
  write('other/x.js', 'changed too\n');
  fs.mkdirSync(path.join(repo, 'app/build'));
  write('app/build/out.js', 'ignored\n');

  assert.deepEqual(outline(await git.compareWithDisk(repo, base, 'app')), [
    ['app/edit.js', 'M'], ['app/fresh.js', 'A'], ['app/gone.js', 'D'], ['app/ui/new.js', 'R'],
  ]);
  assert.equal((await git.compareWithDisk(repo, base, '')).length, 5);
});

test('a folder name with brackets is not read as a pattern, and an equal folder has no differences', async (t) => {
  const { repo, write, base } = makeProject(t);
  write('app/i', 'as a pattern, app/[id] also means this file\n');
  assert.deepEqual(await git.compareWithDisk(repo, base, 'app/[id]'), []);
  write('app/[id]/page.js', 'edited\n');
  assert.deepEqual(outline(await git.compareWithDisk(repo, base, 'app/[id]')), [['app/[id]/page.js', 'M']]);
});

test('a file that is on disk but no longer tracked is compared by its content', async (t) => {
  const { repo, g, write, base } = makeProject(t);
  g('rm', '-q', '--cached', 'app/same.js', 'app/edit.js');
  write('app/edit.js', 'edited\n');
  assert.deepEqual(outline(await git.compareWithDisk(repo, base, 'app')), [['app/edit.js', 'M']]);
  await assert.rejects(git.compareWithDisk(repo, '--output=x', 'app'), /Invalid commit id/);
});
