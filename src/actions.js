'use strict';
const path = require('node:path');
const vscode = require('vscode');
const git = require('./git');
const { getBranches } = require('./branches');
const { inOneLine, SOURCE_CONTROL } = require('./errors');
const { pickOnto, undoPick, pickArguments, folderOf } = require('./pick');

/** The ref Git leaves behind while each operation is stopped on conflicts. */
const CONFLICT_MARKERS = { merge: 'MERGE_HEAD', rebase: 'REBASE_HEAD', 'cherry-pick': 'CHERRY_PICK_HEAD', revert: 'REVERT_HEAD' };

async function confirm(message, button, detail) {
  return (await vscode.window.showWarningMessage(message, { modal: true, detail }, button)) === button;
}

/** Look the ref up again, so an action never runs on a name that is gone or looks like an option. */
async function findRef(repo, full) {
  const ref = (await git.getRefs(repo)).find((r) => r.full === full);
  if (!ref) throw new Error('That branch or tag no longer exists.');
  if (ref.name.startsWith('-')) throw new Error('Names that start with "-" are not supported.');
  return ref;
}

async function findStash(repo, sha) {
  const stash = (await git.getStashes(repo)).find((s) => s.sha === sha);
  if (!stash) throw new Error('That stash no longer exists.');
  return stash.name;
}

async function askName(repo, kind) {
  const name = await vscode.window.showInputBox({ prompt: `Name of the new ${kind}`, ignoreFocusOut: true });
  if (!name) return null;
  if (name.startsWith('-')) throw new Error(`"${name}" is not a valid ${kind} name.`);
  await git.run(repo, ['check-ref-format', `refs/heads/${name}`]).catch(() => {
    throw new Error(`"${name}" is not a valid ${kind} name.`);
  });
  return name;
}

/** Run a command that can stop on conflicts, and offer to undo it when it does. Returns what happened, in words. */
async function runOrAbort(repo, args, done) {
  try {
    await git.run(repo, args);
    return done;
  } catch (error) {
    const operation = args[0];
    const marker = CONFLICT_MARKERS[operation];
    const stopped = (await git.run(repo, ['rev-parse', '-q', '--verify', marker], { okCodes: [0, 1] })).trim();
    if (!stopped) throw error;
    const choice = await vscode.window.showWarningMessage(
      `The ${operation} stopped on conflicts.`,
      { modal: true, detail: 'Keep it to fix the conflicts in Source Control, or abort to go back.' },
      'Keep and Fix', 'Abort',
    );
    if (choice !== 'Abort') return undefined;
    await git.run(repo, [operation, '--abort']);
    return `The ${operation} was aborted. Everything is as it was.`;
  }
}

/** Put uncommitted changes aside, do the work, and bring them back, also when the work fails. */
async function keepingWork(repo, work) {
  const newest = async () => (await git.run(repo, ['rev-parse', '-q', '--verify', 'refs/stash'], { okCodes: [0, 1] })).trim();
  const before = await newest();
  await git.run(repo, ['stash', 'push', '-m', 'Put aside by My Commit Graph']);
  const saved = await newest();
  if (saved === before) return work(); // there was nothing to put aside
  try {
    return await work();
  } finally {
    await bringBack(repo, saved);
  }
}

async function bringBack(repo, saved) {
  const pop = async (...options) => git.run(repo, ['stash', 'pop', ...options, await findStash(repo, saved)]);
  // --index also restores what was staged. When that does not fit, the changes come back without it.
  await pop('--index').catch(() => pop()).catch(() => {
    throw Object.assign(new Error('Your changes conflict with the new files.'), {
      text: 'Fix the conflicts in Source Control. Your changes are also still in the stash "Put aside by My Commit Graph", so nothing is lost.', fix: SOURCE_CONTROL,
    });
  });
}

/** Push a branch that the remote does not have yet, and connect the two. */
async function publish(repo, branch) {
  const remotes = (await git.run(repo, ['remote'])).split('\n').filter(Boolean);
  if (!remotes.length) throw new Error('This repository has no remote to push to.');
  const remote = remotes.length === 1 ? remotes[0] : remotes.includes('origin') ? 'origin' : await vscode.window.showQuickPick(remotes, { title: `Publish ${branch} to which remote?` });
  if (!remote) return undefined;
  await runRemote(repo, ['push', '-u', remote, branch]);
  return `Published ${branch}.`;
}

const commits = (count) => `${count} ${count === 1 ? 'commit' : 'commits'}`;
/** The commits in a range such as HEAD..@{upstream}, or null when one side does not exist. */
const countIn = (repo, range) => git.run(repo, ['rev-list', '--count', range]).then(Number, () => null);

async function pull(repo) {
  const { sha } = await git.getHead(repo);
  await runRemote(repo, ['pull', '--ff-only']);
  const count = await countIn(repo, `${sha}..HEAD`);
  return count ? `Pulled ${commits(count)}.` : 'Already up to date.';
}

function runRemote(repo, args) {
  const options = { location: vscode.ProgressLocation.Window, title: `Git ${args[0]}…` };
  return vscode.window.withProgress(options, () => git.run(repo, args));
}

/** Messages with buttons wait for the user, so the action does not wait for them. */
function inBackground(work) {
  work.catch((error) => vscode.window.showErrorMessage(inOneLine(error)));
}

async function offerUndo(repo, ref, text, { before, after }) {
  const choice = await vscode.window.showInformationMessage(text, 'Undo');
  if (choice !== 'Undo') return;
  await undoPick(repo, ref.full, before, after);
  vscode.window.showInformationMessage(`Undone. ${ref.name} is back to how it was.`);
}

/** Do the pick again where the branch lives, and leave the conflicts there to be fixed. */
async function offerToFix(repo, ref, sha, files) {
  const elsewhere = await folderOf(repo, ref.full);
  const isHere = ref.current;
  const button = isHere ? 'Fix Conflicts' : elsewhere ? 'Open Its Folder and Fix' : `Switch to ${ref.name} and Fix`;
  const names = files.slice(0, 5).join('\n') + (files.length > 5 ? `\nand ${files.length - 5} more` : '');
  if (!(await confirm(`This commit conflicts with ${ref.name}. Nothing was changed.`, button, names))) return;
  if (!isHere && !elsewhere) await git.run(repo, ['checkout', ref.name, '--']);
  const folder = elsewhere ?? repo;
  await git.run(folder, await pickArguments(repo, sha)).catch(() => {}); // it stops on the conflicts we expect
  if (!isHere && elsewhere) await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(folder), { forceNewWindow: true });
  else await vscode.commands.executeCommand('workbench.view.scm');
}

const ACTIONS = {
  /** Copy a commit onto a branch. It asks first, because a drop can land on the wrong branch. */
  async pickOnto(repo, { sha, ref: full }) {
    const ref = await findRef(repo, full);
    if (ref.kind !== 'branch') throw new Error(`Check out ${ref.name} first, so that you have a local copy to add the commit to.`);
    const subject = (await git.run(repo, ['show', '-s', '--format=%s', sha])).trim();
    const warning = git.MAIN_BRANCHES.has(ref.name) ? `${ref.name} is a main branch. ` : '';
    if (!(await confirm(`Cherry-pick onto ${ref.name}?`, 'Cherry-Pick', `${subject}\n\n${warning}Nothing is pushed.`))) return;
    const result = await pickOnto(repo, sha, full);
    if (result.status === 'already') vscode.window.showInformationMessage(`${ref.name} already has this change.`);
    else if (result.status === 'conflict') inBackground(offerToFix(repo, ref, sha, result.files));
    else inBackground(offerUndo(repo, ref, `Added "${subject}" to ${ref.name}. It is not pushed yet.`, result));
  },
  async pickOntoBranch(repo, { sha }) {
    const { local } = await getBranches(repo);
    const items = local.sort((a, b) => b.time - a.time).map((branch) => ({ label: branch.name, description: branch.age, full: branch.full }));
    const choice = await vscode.window.showQuickPick(items, { title: 'Cherry-pick onto which branch?' });
    if (choice) await ACTIONS.pickOnto(repo, { sha, ref: choice.full });
  },
  async checkoutCommit(repo, { sha, keepWork }) {
    const checkOut = async () => {
      await git.run(repo, ['checkout', '--detach', sha]);
      return `Checked out ${git.short(sha)}. You are not on a branch now.`;
    };
    if (keepWork) return keepingWork(repo, checkOut);
    if (await confirm(`Check out ${git.short(sha)}?`, 'Check Out', 'You will not be on any branch (detached HEAD).')) return checkOut();
  },
  async checkoutRef(repo, { ref: full, keepWork }) {
    if (keepWork) return keepingWork(repo, () => ACTIONS.checkoutRef(repo, { ref: full }));
    const ref = await findRef(repo, full);
    if (ref.kind === 'branch') {
      await git.run(repo, ['checkout', ref.name, '--']);
      return `Switched to ${ref.name}.`;
    }
    if (ref.kind === 'tag') return ACTIONS.checkoutCommit(repo, { sha: ref.sha });
    const local = ref.name.split('/').slice(1).join('/');
    const exists = (await git.getRefs(repo)).some((r) => r.full === `refs/heads/${local}`);
    await git.run(repo, exists ? ['checkout', local, '--'] : ['checkout', '--track', '-b', local, ref.name]);
    return `Switched to ${local}.`;
  },
  async createBranch(repo, { sha }) {
    const name = await askName(repo, 'branch');
    if (!name) return undefined;
    await git.run(repo, ['checkout', '-b', name, sha]);
    return `Created ${name} and switched to it.`;
  },
  async createTag(repo, { sha }) {
    const name = await askName(repo, 'tag');
    if (!name) return undefined;
    await git.run(repo, ['tag', name, sha]);
    return `Created the tag ${name}.`;
  },
  async cherryPick(repo, { sha }) {
    if (await confirm(`Cherry-pick ${git.short(sha)} onto the current branch?`, 'Cherry-Pick')) {
      return runOrAbort(repo, ['cherry-pick', sha], `Cherry-picked ${git.short(sha)}.`);
    }
  },
  async revert(repo, { sha }) {
    if (await confirm(`Revert ${git.short(sha)}?`, 'Revert', 'This adds a new commit that undoes it.')) {
      return runOrAbort(repo, ['revert', '--no-edit', sha], `Reverted ${git.short(sha)}.`);
    }
  },
  async merge(repo, { ref: full }) {
    const ref = await findRef(repo, full);
    if (await confirm(`Merge ${ref.name} into the current branch?`, 'Merge')) {
      const isNew = await countIn(repo, `HEAD..${ref.full}`);
      return runOrAbort(repo, ['merge', '--no-edit', ref.name], isNew ? `Merged ${ref.name}.` : `${ref.name} was already merged.`);
    }
  },
  async rebase(repo, { sha }) {
    if (await confirm(`Rebase the current branch onto ${git.short(sha)}?`, 'Rebase', 'This rewrites the commits of the current branch.')) {
      return runOrAbort(repo, ['rebase', sha], `Rebased onto ${git.short(sha)}.`);
    }
  },
  async reset(repo, { sha }) {
    const pick = await vscode.window.showQuickPick([
      { label: 'Soft', description: 'Keep all changes staged', mode: '--soft' },
      { label: 'Mixed', description: 'Keep all changes, not staged', mode: '--mixed' },
      { label: 'Hard', description: 'Delete all uncommitted changes', mode: '--hard' },
    ], { placeHolder: `Move the current branch to ${git.short(sha)}` });
    if (!pick) return;
    const detail = pick.mode === '--hard'
      ? 'This permanently deletes your uncommitted changes to tracked files.'
      : 'Commits after this point leave the branch. Your files stay as they are.';
    if (await confirm(`${pick.label} reset the current branch to ${git.short(sha)}?`, `${pick.label} Reset`, detail)) {
      await git.run(repo, ['reset', pick.mode, sha, '--']);
      return `Moved your branch to ${git.short(sha)}.`;
    }
  },
  async deleteBranch(repo, { ref: full }) {
    const ref = await findRef(repo, full);
    if (ref.kind !== 'branch') throw new Error('Only local branches can be deleted here.');
    // -d refuses to delete a branch with unmerged work. There is no force option on purpose.
    if (await confirm(`Delete the local branch ${ref.name}?`, 'Delete')) {
      await git.run(repo, ['branch', '-d', '--', ref.name]);
      return `Deleted ${ref.name}.`;
    }
  },
  async stashSave(repo) {
    const message = await vscode.window.showInputBox({ prompt: `Stash all changes in ${path.basename(repo)}. Message (optional)`, ignoreFocusOut: true });
    if (message === undefined) return undefined;
    const out = await git.run(repo, ['stash', 'push', '-u', ...(message ? ['-m', message] : [])]);
    return out.startsWith('No local changes') ? 'There is nothing to stash.' : 'Stashed your changes.';
  },
  async stashApply(repo, { sha }) {
    await git.run(repo, ['stash', 'apply', await findStash(repo, sha)]);
    return 'Applied the stash. It is still in the list.';
  },
  async stashDrop(repo, { sha }) {
    if (await confirm('Delete this stash?', 'Delete', 'You cannot undo this.')) {
      await git.run(repo, ['stash', 'drop', await findStash(repo, sha)]);
      return 'Deleted the stash.';
    }
  },
  async fetch(repo) {
    await runRemote(repo, ['fetch', '--all', '--prune']);
    const waiting = await countIn(repo, 'HEAD..@{upstream}');
    return waiting ? `Fetched. ${commits(waiting)} to pull.` : waiting === 0 ? 'Fetched. Nothing new to pull.' : 'Fetched.';
  },
  async pull(repo, { keepWork, merge }) {
    if (merge) return ACTIONS.merge(repo, { ref: (await git.run(repo, ['rev-parse', '--symbolic-full-name', '@{upstream}'])).trim() });
    return keepWork ? `${await keepingWork(repo, () => pull(repo))} Your changes are back.` : pull(repo);
  },
  openSourceControl: async () => void (await vscode.commands.executeCommand('workbench.view.scm')),
  async push(repo, { publish: isNew }) {
    const { branch } = await git.getHead(repo);
    if (!branch) throw new Error('Check out a branch before you push.');
    if (isNew) return publish(repo, branch);
    if (await confirm(`Push ${branch}?`, 'Push', `Repository: ${path.basename(repo)}`)) {
      const waiting = await countIn(repo, '@{upstream}..HEAD');
      await runRemote(repo, ['push']);
      return waiting === 0 ? 'There was nothing to push.' : waiting ? `Pushed ${commits(waiting)}.` : `Pushed ${branch}.`;
    }
  },
};

/** Returns what was done in words, or nothing when the user cancelled or was told in another way. */
async function runAction(repo, name, target) {
  if (!Object.hasOwn(ACTIONS, name)) throw new Error('Unknown action.');
  if (target.sha !== undefined) git.assertSha(target.sha);
  return ACTIONS[name](repo, target);
}

module.exports = { runAction };
