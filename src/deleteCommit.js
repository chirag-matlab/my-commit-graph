'use strict';
const git = require('./git');
const { isRebasing, isStopped } = require('./unfinished');

const revertInstead = (sha) => ({ label: 'Revert Instead', name: 'revert', sha });
const problem = (title, text, fix) => Object.assign(new Error(title), { text, fix });

/** What deleting a commit from the branch you are on would do. It throws, and says why, when that is not possible. */
async function planDelete(repo, sha) {
  const { branch, sha: before } = await git.getHead(repo);
  if (!branch) throw new Error('Check out a branch first. You can only delete a commit from the branch you are on.');
  if (await isStopped(repo)) throw new Error('Finish or cancel the merge, rebase or cherry-pick first.');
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
  return { branch, before, newer, subject: subject.trim(), remotes: remotes.split('\n').filter((name) => name && !name.startsWith('refs/')) };
}

/** Put the newer commits on top of the one before it. When they do not fit, everything goes back to how it was. */
async function deleteCommit(repo, sha, { branch, before }) {
  const now = await git.getHead(repo);
  if (now.branch !== branch || now.sha !== before) throw new Error('Your branch changed in the meantime, so nothing was deleted. Try again.');
  const plain = ['updateRefs', 'autoSquash', 'rebaseMerges'].flatMap((name) => ['-c', `rebase.${name}=false`]); // the user's settings could move other branches
  try {
    await git.run(repo, [...plain, 'rebase', '--empty=keep', '--onto', `${sha}^`, sha]);
  } catch (error) {
    if (!(await isRebasing(repo))) throw error; // it never started
    const files = (await git.run(repo, ['diff', '--name-only', '--diff-filter=U', '-z'])).split('\0').filter(Boolean);
    await git.run(repo, ['rebase', '--abort']);
    if (!files.length) throw error;
    throw Object.assign(problem('Newer commits build on this one, so it cannot be deleted.', 'Nothing was changed. They change the same lines in these files. Revert undoes it with a new commit.', revertInstead(sha)), { files });
  }
  return { before, after: (await git.getHead(repo)).sha };
}

module.exports = { planDelete, deleteCommit };
