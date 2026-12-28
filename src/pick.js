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

async function pickArguments(repo, sha) {
  const [, ...parents] = (await git.run(repo, ['rev-list', '--parents', '-n', '1', sha, '--'])).trim().split(' ');
  return ['cherry-pick', ...(parents.length > 1 ? ['-m', '1'] : []), sha]; // of a merge, take what it brought in
}

/**
 * Copy a commit onto a branch without switching to it. A branch that is not checked out anywhere is
 * opened in a temporary folder. When the commit does not fit, the branch is left as it was.
 */
async function pickOnto(repo, sha, branch) {
  const isThere = await git.run(repo, ['merge-base', '--is-ancestor', sha, branch]).then(() => true, () => false);
  if (isThere) return { status: 'already' };
  const before = await tipOf(repo, branch);
  const args = await pickArguments(repo, sha);
  const own = await folderOf(repo, branch);
  if (own) return { ...(await tryPick(own, args)), before, after: await tipOf(repo, branch) };

  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'commit-graph-pick-'));
  const folder = path.join(parent, 'files');
  const noHooks = ['-c', 'core.hooksPath=/dev/null']; // the temporary folder has none of the project's tools
  try {
    await git.run(repo, [...noHooks, 'worktree', 'add', '--quiet', folder, branch.replace('refs/heads/', '')]);
    return { ...(await tryPick(folder, [...noHooks, ...args])), before, after: await tipOf(repo, branch) };
  } finally {
    await git.run(repo, ['worktree', 'remove', '--force', folder]).catch(() => {}); // it may not have been made
    await fs.rm(parent, { recursive: true, force: true });
    await git.run(repo, ['worktree', 'prune', '--expire', 'now']).catch(() => {});
  }
}

async function tryPick(folder, args) {
  const isBusy = () => git.run(folder, ['rev-parse', '-q', '--verify', 'CHERRY_PICK_HEAD'], { okCodes: [0, 1] });
  if ((await isBusy()).trim()) throw new Error('A cherry-pick is already in progress on that branch. Finish it first.');
  try {
    await git.run(folder, args);
    return { status: 'done' };
  } catch (error) {
    if (!(await isBusy()).trim()) throw error; // it never started, for example because of uncommitted changes
    const files = (await git.run(folder, ['diff', '--name-only', '--diff-filter=U', '-z'])).split('\0').filter(Boolean);
    await git.run(folder, ['cherry-pick', '--abort']);
    return files.length ? { status: 'conflict', files } : { status: 'already' };
  }
}

/** Put the branch back, but only when nothing was added to it since. */
async function undoPick(repo, branch, before, after) {
  if ((await tipOf(repo, branch)) !== after) throw new Error('The branch has newer commits, so this can no longer be undone here.');
  const folder = await folderOf(repo, branch);
  if (folder) await git.run(folder, ['reset', '--keep', before]); // --keep stops rather than lose uncommitted work
  else await git.run(repo, ['update-ref', branch, before, after]);
}

module.exports = { pickOnto, undoPick, pickArguments, folderOf };
