'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const git = require('./git');

const CONFLICT_LINE = /^(?:<{7}|>{7})(?: |\r?$)/m;

/** The ref Git leaves behind while an operation is stopped, or '' when there is none. */
const markerOf = async (repo, marker) => (await git.run(repo, ['rev-parse', '-q', '--verify', marker], { okCodes: [0, 1] })).trim();

async function isRebasing(repo) {
  const out = await git.run(repo, ['rev-parse', '--git-path', 'rebase-merge', '--git-path', 'rebase-apply']);
  const found = await Promise.all(out.trim().split('\n').map((dir) => fs.stat(path.resolve(repo, dir)).then(() => true, () => false)));
  return found.includes(true);
}

/** Is a merge, rebase, cherry-pick or revert waiting to be finished? */
async function isStopped(repo) {
  const found = await Promise.all([isRebasing(repo), ...['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD'].map((marker) => markerOf(repo, marker))]);
  return found.some(Boolean);
}

/**
 * The files that had conflicts, as { path, state }: 'marked' still has conflict lines, 'fixed' is ready,
 * and 'choose' has no lines to look at (one side deleted it, or it is not text), so the user picks a version. See settle.
 */
async function conflictFiles(repo) {
  const list = async (option) => {
    const stages = new Map();
    for (const record of (await git.run(repo, ['ls-files', option, '-z'])).split('\0').filter(Boolean)) {
      const [info, file] = [record.slice(0, record.indexOf('\t')), record.slice(record.indexOf('\t') + 1)];
      const [mode, , stage] = info.split(' ');
      stages.set(file, { ...stages.get(file), [stage]: mode });
    }
    return stages;
  };
  const [waiting, staged] = await Promise.all([list('-u'), list('--resolve-undo')]);
  // A file can be staged with its conflict lines still in it.
  const stagedTooEarly = staged.size
    ? (await git.run(repo, ['--literal-pathspecs', 'grep', '--cached', '-I', '-l', '-z', '-E', '^(<{7}|>{7}) ', '--', ...staged.keys()], { okCodes: [0, 1] })).split('\0').filter(Boolean)
    : [];
  const files = [...new Set([...waiting.keys(), ...stagedTooEarly])];
  if (!files.length) return [];
  const attributes = (await git.run(repo, ['check-attr', '-z', 'merge', '--', ...files])).split('\0'); // path, "merge", value, and so on
  const notMerged = new Set(files.filter((_, i) => ['unset', 'binary'].includes(attributes[i * 3 + 2])));
  return Promise.all(files.map(async (file) => {
    const stages = waiting.get(file);
    const isText = !stages || (stages[2]?.startsWith('100') && stages[3]?.startsWith('100'));
    if (!isText || notMerged.has(file)) return { path: file, state: 'choose' };
    try {
      const text = await fs.readFile(path.join(repo, file), 'utf8');
      return { path: file, state: text.includes('\0') ? 'choose' : CONFLICT_LINE.test(text) ? 'marked' : 'fixed' };
    } catch (error) {
      return { path: file, state: error.code === 'ENOENT' ? 'fixed' : 'choose' }; // deleting the file is a way to solve it
    }
  }));
}

const isNothingStaged = async (repo) => !(await git.run(repo, ['diff', '--cached', '--name-only', '-z']));

/** The cherry-pick that waits to be finished, or null. left: the files that still need work. */
async function unfinishedPick(repo) {
  const sha = await markerOf(repo, 'CHERRY_PICK_HEAD');
  if (!sha || await isRebasing(repo)) return null;
  const [subject, { branch }, files, isEmpty] = await Promise.all([
    git.run(repo, ['show', '-s', '--format=%s', sha]), git.getHead(repo), conflictFiles(repo), isNothingStaged(repo),
  ]);
  return {
    sha, subject: subject.trim(), branch, isEmpty,
    left: files.filter((file) => file.state !== 'fixed'), fixed: files.filter((file) => file.state === 'fixed').map((file) => file.path),
  };
}

/** The screen can be older than the repository, so look again before each step. */
async function expectPick(repo, sha) {
  const pick = await unfinishedPick(repo);
  if (!pick) throw new Error('This cherry-pick is already finished or cancelled.');
  if (pick.sha !== sha) throw new Error('Another cherry-pick is waiting now. Look at it, then try again.');
  return pick;
}

/** What each side did with a file that needs a choice: { ours, theirs }, true when that side still has the file. */
async function sidesOf(repo, sha, file) {
  const { left } = await expectPick(repo, sha);
  if (!left.some(({ path: other, state }) => other === file && state === 'choose')) throw new Error('This file has no choice to make any more.');
  const records = (await git.run(repo, ['--literal-pathspecs', 'ls-files', '-u', '-z', '--', file])).split('\0').filter(Boolean).map((record) => record.split('\t')[0].split(' '));
  if (records.some(([mode]) => mode === '160000')) throw new Error('This is a submodule. Choose its version in the terminal, then stage it.');
  const has = (stage) => records.some((record) => record[2] === stage);
  return { ours: has('2'), theirs: has('3') };
}

/** version: 'ours' (the branch), 'theirs' (the commit), 'file' (the one on disk now) or 'none' to delete it. */
async function settle(repo, file, version) {
  const run = (...args) => git.run(repo, ['--literal-pathspecs', ...args, '--', file]);
  if (version === 'none') return run('rm', '-q');
  if (version !== 'file') await run('checkout', `--${version}`);
  return run('add', '-f');
}

/** Git can go on with the next commit when several were picked at once, and stop there again. */
async function goOn(repo, option, sha) {
  try {
    await git.run(repo, ['cherry-pick', option]);
    return 'done';
  } catch (error) {
    const next = await markerOf(repo, 'CHERRY_PICK_HEAD');
    if (next && next !== sha) return 'next';
    throw error;
  }
}

/** Returns 'done', 'next' when another commit of the same cherry-pick now waits, or 'empty' when nothing is left to add. */
async function finishPick(repo, sha) {
  const { left, fixed } = await expectPick(repo, sha);
  if (left.length) {
    throw Object.assign(new Error('Some files still have conflicts.'), { text: 'Fix these files and save them, then finish. Nothing was changed.', files: left.map((file) => file.path) });
  }
  if (fixed.length) await git.run(repo, ['--literal-pathspecs', 'add', '-A', '--', ...fixed]);
  if (await isNothingStaged(repo)) return 'empty';
  return goOn(repo, '--continue', sha);
}

async function skipPick(repo, sha) {
  if (!(await expectPick(repo, sha)).isEmpty) throw new Error('This cherry-pick has changes now, so it was not skipped.');
  return goOn(repo, '--skip', sha);
}

async function cancelPick(repo, sha) {
  await expectPick(repo, sha);
  await git.run(repo, ['cherry-pick', '--abort']);
}

module.exports = { sidesOf, settle, unfinishedPick, finishPick, skipPick, cancelPick, isRebasing, isStopped };
