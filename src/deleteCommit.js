'use strict';
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const git = require('./git');
const { folderOf, tipOf, undoPick } = require('./pick');
const { isRebasing, isStopped } = require('./unfinished');

const revertInstead = (sha) => ({ label: 'Revert Instead', name: 'revert', sha });
const problem = (title, text, fix) => Object.assign(new Error(title), { text, fix });

/** The branch you are on, or another local one: { branch, full, before, isOther }. */
async function branchFor(repo, sha, other) {
  if (other) {
    const before = await tipOf(repo, other.full);
    if (before !== sha) throw new Error(`Only the newest commit of ${other.name} can be deleted from here. Check out ${other.name} to delete an older one.`);
    return { branch: other.name, full: other.full, before, isOther: true };
  }
  const { branch, sha: before } = await git.getHead(repo);
  if (!branch) throw new Error('Check out a branch first. You can only delete a commit from the branch you are on.');
  if (await isStopped(repo)) throw new Error('Finish or cancel the merge, rebase or cherry-pick first.');
  return { branch, full: `refs/heads/${branch}`, before, isOther: false };
}

/** What deleting a commit would do. other: a local branch you are not on. It throws, and says why, when it is not possible. */
async function planDelete(repo, sha, other) {
  const place = await branchFor(repo, sha, other);
  const { branch, before } = place;
  const isInBranch = await git.run(repo, ['merge-base', '--is-ancestor', sha, before]).then(() => true, () => false);
  if (!isInBranch) throw new Error(`This commit is not in ${branch}, the branch you are on.`);
  const count = async (...args) => Number(await git.run(repo, ['rev-list', '--count', ...args, `${sha}..${before}`, '--']));
  const [family, newer, merges, subject, remotes] = await Promise.all([
    git.run(repo, ['rev-list', '--parents', '-n', '1', sha, '--']), count(), count('--merges', '--ancestry-path'),
    git.run(repo, ['show', '-s', '--format=%s', sha]),
    git.run(repo, ['for-each-ref', '--contains', sha, '--format=%(symref)%(refname:short)', 'refs/remotes']),
  ]);
  const parents = family.trim().split(' ').length - 1;
  if (!parents) throw new Error('The first commit of a repository cannot be deleted.');
  if (parents > 1) throw new Error('A merge commit cannot be deleted here.');
  // Git would make a newer merge again, and lose what was changed by hand in it.
  if (merges) throw problem('A newer merge commit is built on this one, so it cannot be deleted.', 'Nothing was changed. Revert undoes it with a new commit.', revertInstead(sha));
  return { ...place, newer, subject: subject.trim(), remotes: remotes.split('\n').filter((name) => name && !name.startsWith('refs/')) };
}

/**
 * How the remote copy of the branch takes part, or null when it does not have the commit.
 * remote: { remote, from, tip } from remoteOf. unpushed: commits that only the local branch has. canFollow: it has no commits that are missing here.
 */
async function planRemote(repo, sha, plan, remote) {
  const was = remote && (await git.run(repo, ['rev-parse', '-q', '--verify', remote.tip], { okCodes: [0, 1] })).trim();
  const isIn = (older, newer) => git.run(repo, ['merge-base', '--is-ancestor', older, newer]).then(() => true, () => false);
  if (!was || !(await isIn(sha, was))) return null;
  const unpushed = Number(await git.run(repo, ['rev-list', '--count', `${was}..${plan.before}`, '--']));
  return { ...remote, name: remote.tip.replace('refs/remotes/', ''), was, unpushed, canFollow: await isIn(was, plan.before) };
}

/** Move the remote copy of a branch, but only when it still is where we last saw it. Nobody's new work is lost. */
const moveRemote = (push, { remote, from }, expected, to) => push(['push', `--force-with-lease=${from}:${expected}`, remote, `${to}:${from}`]);

/**
 * Delete in a branch that you are not on, or here and on the remote. The remote goes first, so that nothing changes here when it refuses.
 * shared: what planRemote found, when the remote follows. push(args) runs Git for a remote. keepingWork(folder, work) puts open changes aside.
 */
async function deleteInPlaces(repo, sha, plan, { shared, keepsFiles, push, keepingWork }) {
  const after = sha === plan.before ? (await git.run(repo, ['rev-parse', `${sha}^`])).trim() : await tipWithout(repo, sha, plan.before);
  // The commits that were not pushed yet stay on top, and only here.
  const now = shared && (await git.run(repo, ['rev-parse', `${after}~${shared.unpushed}`])).trim();
  await expectSame(repo, plan);
  const move = async () => {
    if (shared) await moveRemote(push, shared, shared.was, now);
    await undoPick(repo, plan.full, after, plan.before, keepsFiles); // it moves the branch and its files
  };
  const folder = await folderOf(repo, plan.full);
  await (folder && !keepsFiles ? keepingWork(folder, move) : move());
  return { before: plan.before, after, shared: shared && { ...shared, now } };
}

/** Put the newer commits on top of the one before it. When they do not fit, everything goes back to how it was. */
async function deleteCommit(repo, sha, plan) {
  await expectSame(repo, plan);
  await rebaseWithout(repo, sha);
  return { before: plan.before, after: (await git.getHead(repo)).sha };
}

/** The same, but no file changes, so what the commit did becomes uncommitted work. The new commits are made in a temporary folder. */
async function deleteKeepingChanges(repo, sha, plan) {
  const after = sha === plan.before ? (await git.run(repo, ['rev-parse', `${sha}^`])).trim() : await tipWithout(repo, sha, plan.before);
  await expectSame(repo, plan);
  await git.run(repo, ['reset', '--soft', after]);
  return { before: plan.before, after };
}

async function tipWithout(repo, sha, tip) {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'commit-graph-pick-'));
  const folder = path.join(parent, 'files');
  const noHooks = ['-c', 'core.hooksPath=/dev/null']; // the temporary folder has none of the project's tools
  try {
    await git.run(repo, [...noHooks, 'worktree', 'add', '--quiet', '--detach', folder, tip]);
    await rebaseWithout(folder, sha, noHooks);
    return (await git.getHead(folder)).sha;
  } finally {
    await git.run(repo, ['worktree', 'remove', '--force', folder]).catch(() => {}); // it may not have been made
    await fs.rm(parent, { recursive: true, force: true });
    await git.run(repo, ['worktree', 'prune', '--expire', 'now']).catch(() => {});
  }
}

async function expectSame(repo, { branch, full, before, isOther }) {
  const now = isOther ? { branch, sha: await tipOf(repo, full) } : await git.getHead(repo);
  if (now.branch !== branch || now.sha !== before) throw new Error('Your branch changed in the meantime, so nothing was deleted. Try again.');
}

async function rebaseWithout(repo, sha, options = []) {
  const plain = ['updateRefs', 'autoSquash', 'rebaseMerges'].flatMap((name) => ['-c', `rebase.${name}=false`]); // the user's settings could move other branches
  try {
    await git.run(repo, [...options, ...plain, 'rebase', '--empty=keep', '--onto', `${sha}^`, sha]);
  } catch (error) {
    if (!(await isRebasing(repo))) throw error; // it never started
    const files = (await git.run(repo, ['diff', '--name-only', '--diff-filter=U', '-z'])).split('\0').filter(Boolean);
    await git.run(repo, ['rebase', '--abort']);
    if (!files.length) throw error;
    throw Object.assign(problem('Newer commits build on this one, so it cannot be deleted.', 'Nothing was changed. They change the same lines in these files. Revert undoes it with a new commit.', revertInstead(sha)), { files });
  }
}

module.exports = { planDelete, planRemote, moveRemote, deleteInPlaces, deleteCommit, deleteKeepingChanges };
