'use strict';
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const git = require('./git');

/** The folder that has a branch checked out, or null. */
async function folderOf(repo, branch) {
  const out = await git.run(repo, ['worktree', 'list', '--porcelain']);
  const block = out.split('\n\n').find((text) => text.split('\n').includes(`branch ${branch}`));
  return block ? block.match(/^worktree (.*)$/m)[1] : null;
}

const tipOf = async (repo, branch) => (await git.run(repo, ['rev-parse', '--verify', branch])).trim();

/** shas: oldest first. The ones the branch already has are left out. */
async function pickArguments(repo, shas, branch) {
  const isThere = await Promise.all(shas.map((sha) => git.run(repo, ['merge-base', '--is-ancestor', sha, branch]).then(() => true, () => false)));
  const wanted = shas.filter((_, i) => !isThere[i]);
  if (!wanted.length) return null;
  const merges = await git.run(repo, ['rev-list', '--no-walk', '--merges', ...wanted, '--']);
  return ['cherry-pick', ...(merges ? ['-m', '1'] : []), ...wanted]; // of a merge, take what it brought in
}

/**
 * Copy commits (oldest first) onto a branch without switching to it. A branch that is not checked out anywhere is
 * opened in a temporary folder. When one of them does not fit, the branch is left as it was.
 */
async function pickOnto(repo, shas, branch) {
  const args = await pickArguments(repo, shas, branch);
  if (!args) return { status: 'already' };
  const before = await tipOf(repo, branch);
  const result = async (picked) => {
    const after = await tipOf(repo, branch);
    return { ...picked, ...(picked.status === 'done' && before === after && { status: 'already' }), before, after };
  };
  return result(await inBranch(repo, branch, (folder, options) => tryPick(folder, args, options)));
}

/** Work on a branch where it is open, or else in a temporary folder, so that the user stays on their own branch. */
async function inBranch(repo, branch, work) {
  const own = await folderOf(repo, branch);
  if (own) return work(own, []);
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'commit-graph-pick-'));
  const folder = path.join(parent, 'files');
  const noHooks = ['-c', 'core.hooksPath=/dev/null']; // the temporary folder has none of the project's tools
  try {
    await git.run(repo, [...noHooks, 'worktree', 'add', '--quiet', folder, branch.replace('refs/heads/', '')]);
    return await work(folder, noHooks);
  } finally {
    await git.run(repo, ['worktree', 'remove', '--force', folder]).catch(() => {}); // it may not have been made
    await fs.rm(parent, { recursive: true, force: true });
    await git.run(repo, ['worktree', 'prune', '--expire', 'now']).catch(() => {});
  }
}

/** Add the opposite of a commit to a branch. When it does not fit, the branch is left as it was. */
async function revertOn(repo, sha, branch) {
  const before = await tipOf(repo, branch);
  await inBranch(repo, branch, async (folder, options) => {
    try {
      await git.run(folder, [...options, 'revert', '--no-edit', sha]);
    } catch (error) {
      await git.run(folder, ['revert', '--abort']).catch(() => {}); // it may not have started
      throw error;
    }
  });
  return { before, after: await tipOf(repo, branch) };
}

/** A commit whose changes are all there already is skipped. */
async function tryPick(folder, args, options = []) {
  const isBusy = () => git.run(folder, ['rev-parse', '-q', '--verify', 'CHERRY_PICK_HEAD'], { okCodes: [0, 1] });
  if ((await isBusy()).trim()) throw new Error('A cherry-pick is already in progress on that branch. Finish it first.');
  let stoppedAt = null;
  for (let step = args; ; step = ['cherry-pick', '--skip']) {
    try {
      await git.run(folder, [...options, ...step]);
      return { status: 'done' };
    } catch (error) {
      const at = (await isBusy()).trim();
      if (!at || at === stoppedAt) throw error; // it never started, for example because of uncommitted changes
      const changed = async (...filter) => (await git.run(folder, ['diff', '--name-only', '-z', ...filter])).split('\0').filter(Boolean);
      const files = await changed('--diff-filter=U');
      const isEmpty = !files.length && !(await changed('--cached')).length;
      stoppedAt = at; // skipping the same commit twice would go on forever
      if (isEmpty) continue;
      await git.run(folder, ['cherry-pick', '--abort']);
      if (files.length) return { status: 'conflict', files };
      throw error; // for example a check of the project that refused the commit
    }
  }
}

/** Put the branch back, but only when nothing was added to it since. keepsFiles: no file changes, only the branch moves. */
async function undoPick(repo, branch, before, after, keepsFiles = false) {
  if ((await tipOf(repo, branch)) !== after) throw new Error('The branch has newer commits, so this can no longer be undone here.');
  const folder = await folderOf(repo, branch);
  if (folder) await git.run(folder, ['reset', keepsFiles ? '--soft' : '--keep', before]); // --keep stops rather than lose uncommitted work
  else await git.run(repo, ['update-ref', branch, before, after]);
}

/** The local branches that got a cherry-pick, newest first. Git's own log of each branch knows it, also for picks made elsewhere. */
async function recentPicks(repo) {
  const out = await git.run(repo, ['log', '-g', '--branches', '--grep-reflog=cherry-pick', '--date=unix', '--format=%gD']);
  const last = new Map(); // of each branch, the first one is the newest
  for (const [, name, time] of out.matchAll(/^(?:refs\/heads\/)?(.+)@\{(\d+)\}$/gm)) if (!last.has(name)) last.set(name, Number(time));
  return [...last].sort((a, b) => b[1] - a[1]).map(([name]) => `refs/heads/${name}`);
}

module.exports = { recentPicks, pickOnto, revertOn, tipOf, undoPick, pickArguments, folderOf };
