'use strict';

const SOURCE_CONTROL = { label: 'Open Source Control', name: 'openSourceControl' };
const STAYED = 'Nothing was changed.';
const SWITCH = { what: 'Switching', text: 'Stash your changes, switch, and get them back in one step.', label: 'Stash, Switch and Restore' };
const PULL = { what: 'Pulling', text: 'Stash your changes, pull, and get them back in one step.', label: 'Stash, Pull and Restore' };
const RETRY = { pull: PULL, pullTo: PULL, checkoutRef: SWITCH, checkoutCommit: SWITCH };

/** Do the same again with the changes put aside. Other actions can only put them aside first. */
const setAside = ({ name, ref, sha }) => (RETRY[name] ? { label: RETRY[name].label, name, ref, sha, keepWork: true } : { label: 'Stash Changes', name: 'stashSave' });

/** What Git says (in English, see git.js) and how we say it. The first match counts. asked: the action that failed. */
const CASES = [
  [/untracked working tree files would be (?:overwritten|removed)/, () => ({
    title: 'This would replace files that are not in Git yet', text: `${STAYED} Move or rename them, then try again.`,
  })],
  [/local changes to the following files would be overwritten|(?:unstaged|uncommitted) changes|not uptodate\. Cannot merge/, (asked) => ({
    title: `${RETRY[asked.name]?.what ?? 'This'} would overwrite your changes`, fix: setAside(asked),
    text: `${STAYED} ${RETRY[asked.name]?.text ?? 'Commit your changes or stash them, then try again.'}`,
  })],
  [/unmerged files|unresolved conflict|not concluded your|needs merge|resolve your current index|already in progress|is already a rebase-(?:merge|apply)/, () => ({
    title: 'An earlier merge or rebase is not finished', text: 'Fix the conflicts in Source Control and commit, then try again.', fix: SOURCE_CONTROL,
  })],
  [/CONFLICT \(/, () => ({ title: 'There are conflicts to fix', text: 'Your changes and the other ones touch the same lines. Fix them in Source Control.', fix: SOURCE_CONTROL })],
  [/Not possible to fast-forward|divergent branches|can't be fast-forwarded/, () => ({
    title: 'Your branch and the remote both have new commits', text: `${STAYED} Merge the remote commits into your branch to continue.`, fix: { label: 'Merge Remote Commits…', name: 'pull', merge: true },
  })],
  [/couldn't find remote ref/, () => ({ title: 'This branch is not on the remote any more', text: 'Fetch all branches to update the list.', fix: { label: 'Fetch All', name: 'fetch' } })],
  [/\(stale info\)/, () => ({ title: 'Someone pushed in the meantime', text: 'Nothing was changed. Fetch first and look at the new commits, then try again.', fix: { label: 'Fetch All', name: 'fetch' } })],
  [/\[rejected\].*\((?:non-fast-forward|fetch first)\)/, (asked) => ({
    title: 'The remote has commits that you do not have yet', text: 'Nothing was pushed. Pull first, then push again.', fix: asked.name === 'pushBranch' ? { label: 'Pull', name: 'pullBranch', ref: asked.ref } : { label: 'Pull', name: 'pull' },
  })],
  [/\[remote rejected\]|protected branch|GH0\d\d/, (asked) => ({
    title: 'The remote refused your push',
    text: asked.name === 'deleteCommit' ? 'Nothing was deleted, not here and not there. The branch may be protected. Revert undoes the commit without changing the history.' : 'The branch may be protected. Push to another branch and open a pull request, or ask the owner.',
  })],
  [/no tracking information/, () => ({ title: 'This branch is not connected to a remote branch', text: 'There is nothing to pull. Push the branch first to publish it.' })],
  [/Authentication failed|could not read (?:Username|Password)|Permission denied \(|returned error: 40[13]|Repository not found|Permission to .* denied/, () => ({
    title: 'The remote did not let you in', text: 'Check that you are signed in to Git with the right account, and that it has access.',
  })],
  [/Could not resolve host|unable to access|timed out|Connection (?:refused|reset|closed)|Network is unreachable/i, () => ({ title: 'The remote cannot be reached', text: 'Check your internet connection or VPN, then try again.' })],
  [/'([^']+\.lock)': File exists/, (asked, [, file]) => ({ title: 'Another Git command is still running here', text: 'Wait a moment, then try again. If it stays, an earlier command stopped halfway, and you can delete this file:', code: file })],
  [/not fully merged/, () => ({ title: 'This branch has work that is not merged, so it was not deleted', text: 'Merge it first. To delete it anyway, use the terminal.' })],
  [/is already (?:checked out|used by worktree) at '([^']+)'/, (asked, [, folder]) => ({ title: 'That branch is open in another folder', text: folder })],
  [/Author identity unknown|tell me who you are/, () => ({ title: 'Git does not know your name and email yet', text: 'Set user.name and user.email with git config, then try again.' })],
  [/dubious ownership[^]*?(git config .*)/, (asked, [, command]) => ({ title: 'Git does not trust this folder, because another user owns it', text: 'To allow it, run this in the terminal:', code: command })],
  [/not a git repository/i, () => ({ title: 'This folder is not a Git repository', text: 'It may have been moved or deleted.' })],
  [/spawn .*ENOENT/, () => ({ title: 'Git or the folder of this repository was not found', text: 'Check that Git is installed and that the folder still exists.' })],
];

const withoutPasswords = (text) => text.replace(/(\w:\/\/)[^/\s@]+@/g, '$1');

/** An error in plain words: { title, text, files, code, fix, raw }. fix is a button: its label, and the action it runs. */
function explain(error, asked = {}) {
  if (!error.isGit) return { title: error.message, text: error.text, fix: error.fix, files: error.files ?? [] };
  const raw = withoutPasswords(error.message);
  const files = [...raw.matchAll(/^\t(\S.*)$/gm)].map(([, file]) => file);
  for (const [pattern, words] of CASES) {
    const match = raw.match(pattern);
    if (match) return { files: /would be (?:overwritten|removed)/.test(raw) ? files : [], raw, ...words(asked, match) };
  }
  const lines = raw.split('\n').filter((line) => line.trim());
  const line = lines.find((text) => /^(?:fatal|error): /.test(text)) ?? lines[0] ?? '';
  return { title: 'Git could not do this', text: line.replace(/^(?:fatal|error): /, ''), files: [], raw };
}

/** The same in one line, for places that only show text. */
function inOneLine(error, asked) {
  const { title, text, files, code } = explain(error, asked);
  return [title.replace(/[^.]$/, '$&.'), text, code, files.length > 0 && `Files: ${files.slice(0, 3).join(', ')}${files.length > 3 ? ` and ${files.length - 3} more` : ''}.`].filter(Boolean).join(' ');
}

module.exports = { explain, inOneLine, SOURCE_CONTROL };
