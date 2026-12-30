// The JetBrains plugin runs src/ in a page. This runs it the same way, with a small stand-in for the IDE.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { run } from '../jetbrains/src/main/resources/graph/host.js';
import { makePath } from '../jetbrains/src/main/resources/graph/node.js';

test('paths work as in Node', () => {
  const samples = {
    posix: [['/a/b', '../c'], ['/a', 'b/./c', 'd'], ['/'], ['/a/', 'b'], ['/a', '/b'], ['/a', '../../..']],
    win32: [['C:\\a\\b', '..\\c'], ['C:\\a', 'b/c'], ['C:\\'], ['C:/a/b', '..'], ['\\\\server\\share\\a', '..', '..'], ['C:\\a', 'D:\\b']],
  };
  for (const [name, all] of Object.entries(samples)) {
    const [ours, node] = [makePath(name === 'win32'), path[name]];
    assert.equal(ours.sep, node.sep);
    for (const parts of all) {
      const whole = node.join(...parts);
      assert.equal(ours.join(...parts), whole);
      assert.equal(ours.resolve(...parts), node.resolve(...parts));
      assert.equal(ours.basename(whole), node.basename(whole));
      assert.equal(ours.dirname(whole), node.dirname(whole));
      assert.equal(ours.relative(node.resolve(parts[0]), node.resolve(...parts)), node.relative(node.resolve(parts[0]), node.resolve(...parts)));
    }
  }
});

/** A stand-in for Session.kt. choice: the button the user presses in every question. */
async function open(repo, { choice, everywhere = {} } = {}) {
  const posts = [];
  const calls = [];
  const waiting = [];
  const kind = (file) => ({ name: path.basename(file), type: fs.statSync(file).isDirectory() ? 'folder' : 'file' });
  const files = {
    access: kind, stat: kind,
    readFile: (file) => fs.readFileSync(file, 'utf8'), realpath: (file) => fs.realpathSync(file),
    readdir: (folder) => fs.readdirSync(folder).map((name) => kind(path.join(folder, name))),
    mkdtemp: (file) => fs.mkdtempSync(file), rm: (file) => fs.rmSync(file, { recursive: true, force: true }),
    mkdir: (file) => { fs.mkdirSync(file, { recursive: true }); }, writeFile: (file, text) => fs.writeFileSync(file, text), rename: (from, to) => fs.renameSync(from, to),
  };
  const storage = fs.mkdtempSync(path.join(os.tmpdir(), 'jetbrains-storage-'));
  const answers = {
    start: () => ({ version: '0.1.0', folders: [repo], isDark: true, isShown: true, isWindows: process.platform === 'win32', tmp: os.tmpdir(), storage, everywhere, here: {} }),
    git({ cwd, args, env, input }) {
      const { status, stdout, stderr } = spawnSync('git', args, { cwd, env: { ...process.env, ...env }, input, encoding: 'utf8' });
      return { code: status, out: stdout, err: stderr };
    },
    file: ({ name, path: file, rest }) => files[name](file, ...rest),
    post(message) { posts.push(message); waiting.splice(0).forEach((look) => look()); },
    message: ({ buttons }) => (buttons.includes(choice) ? choice : null),
  };
  const call = async (name, data = {}) => {
    calls.push({ name, ...data });
    return JSON.parse(JSON.stringify((await answers[name]?.(data)) ?? null)); // as it arrives over the bridge
  };
  const read = async (file) => fs.readFileSync(new URL(`../src/${file.slice(2)}.js`, import.meta.url), 'utf8');
  const hear = await run(call, read);
  const answer = async (type) => {
    for (;;) {
      const at = posts.findIndex((post) => post.type === type);
      if (at >= 0) return posts.splice(at, 1)[0];
      const error = posts.find((post) => post.type === 'error');
      if (error) throw new Error(error.title);
      await new Promise((resolve) => { waiting.push(resolve); });
    }
  };
  const close = () => { hear({ type: 'closed' }); fs.rmSync(storage, { recursive: true, force: true }); };
  return { calls, answer, close, send: (message) => hear({ type: 'message', message }) };
}

function makeRepo(t) {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'jetbrains-repo-')));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true, maxRetries: 5 }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8' }).trim();
  const commit = (file, text) => { fs.writeFileSync(path.join(repo, file), text); git('add', '.'); git('commit', '-qm', `Add ${file}`); return git('rev-parse', 'HEAD'); };
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.com');
  git('config', 'commit.gpgsign', 'false');
  commit('one.txt', 'one\n');
  git('branch', 'release');
  return { repo, git, commit };
}

test('the graph, the details and a diff reach the page', async (t) => {
  const { repo, commit } = makeRepo(t);
  const sha = commit('two.txt', 'two\n');
  const ide = await open(repo);
  t.after(ide.close);
  const { text } = ide.calls.find(({ name }) => name === 'html');
  assert.match(text, /connect-src 'self'/);
  assert.match(text, /<body class="vscode-dark no-sidebar graph-page">/);
  assert.match(text, /src="\/page\.js"/);

  ide.send({ type: 'load', request: 1, filter: 'all', limit: 1000, fresh: true });
  const { graph, isNewUser } = await ide.answer('graph');
  assert.deepEqual(graph.rows.map(({ subject }) => subject), ['Add two.txt', 'Add one.txt']);
  assert.equal(isNewUser, true);

  ide.send({ type: 'details', sha });
  const { details } = await ide.answer('details');
  assert.deepEqual(details.files.map((file) => file.path), ['two.txt']);

  ide.send({ type: 'openFile', base: details.base, sha, file: details.files[0] });
  await ide.answer('done');
  const { before, after } = ide.calls.find(({ name }) => name === 'diff');
  assert.deepEqual([before.text, after.text], ['', 'two\n']);
});

test('someone who had the plugin before gets no tour', async (t) => {
  const ide = await open(makeRepo(t).repo, { everywhere: { version: '0.1.0' } });
  t.after(ide.close);
  ide.send({ type: 'load', request: 1, filter: 'all', limit: 1000, fresh: true });
  assert.equal((await ide.answer('graph')).isNewUser, false);
});

test('a cherry-pick asks first, and then lands on the other branch', async (t) => {
  const { repo, git, commit } = makeRepo(t);
  const sha = commit('two.txt', 'two\n');
  for (const [choice, expected] of [[undefined, 'Add one.txt'], ['Cherry-Pick', 'Add two.txt']]) {
    const ide = await open(repo, { choice });
    ide.send({ type: 'load', request: 1, filter: 'all', limit: 1000 });
    await ide.answer('graph');
    ide.send({ type: 'action', name: 'pickOnto', sha, ref: 'refs/heads/release' });
    await ide.answer('done');
    assert.equal(git('log', '-1', '--format=%s', 'release'), expected);
    ide.close();
  }
  assert.equal(git('branch', '--show-current'), 'main');
});
