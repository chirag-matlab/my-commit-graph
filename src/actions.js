'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const vscode = require('vscode');
const git = require('./git');
const { getBranches } = require('./branches');
const { inOneLine, SOURCE_CONTROL } = require('./errors');
const { pickOnto, revertOn, tipOf, undoPick, pickArguments, folderOf, recentPicks } = require('./pick');
const { finishPick, skipPick, cancelPick, sidesOf, settle } = require('./unfinished');
const { planDelete, planRemote, moveRemote, deleteInPlaces, deleteCommit, deleteKeepingChanges } = require('./deleteCommit');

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
      { modal: true, detail: `Keep it to fix the conflicts ${operation === 'cherry-pick' ? 'and finish it in the graph' : 'in Source Control'}, or abort to go back.` },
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
  if (!remotes.length) {
    throw Object.assign(new Error('This repository has no remote, so there is nowhere to push.'), { text: 'Nothing was pushed. Add a remote in the terminal first, for example: git remote add origin <address>' });
  }
  const preferred = (await git.run(repo, ['config', '--get', 'remote.pushDefault'], { okCodes: [0, 1] })).trim();
  const remote = remotes.includes(preferred) ? preferred : remotes.length === 1 ? remotes[0] : remotes.includes('origin') ? 'origin' : await vscode.window.showQuickPick(remotes, { title: `Publish ${branch} to which remote?` });
  if (!remote) return undefined;
  if (!(await confirm(`Publish ${branch} to ${remote}?`, 'Publish', `Repository: ${path.basename(repo)}\nThe branch is not on the remote yet. This puts it there, with its commits.`))) return undefined;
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

/** Where a branch lives on the remote: { remote, from, tip }, or null for a local branch that is not connected to one. tip: our copy of it. */
async function remoteOf(repo, ref) {
  if (ref.kind === 'branch') {
    const [remote, from, tip] = (await git.run(repo, ['for-each-ref', '--format=%(upstream:remotename)%1f%(upstream:remoteref)%1f%(upstream)', ref.full])).trim().split('\x1f');
    return remote && from ? { remote, from, tip } : null;
  }
  const remotes = (await git.run(repo, ['remote'])).split('\n').filter((name) => name && ref.name.startsWith(`${name}/`));
  const remote = remotes.sort((a, b) => b.length - a.length)[0]; // the name of a remote can have a slash too
  return remote ? { remote, from: `refs/heads/${ref.name.slice(remote.length + 1)}`, tip: ref.full } : null;
}

/** Get the newest commits of one branch from the remote, and nothing else. */
async function fetchOne(repo, full) {
  const ref = await findRef(repo, full);
  const place = await remoteOf(repo, ref);
  if (!place) throw new Error(`${ref.name} is not connected to a remote branch.`);
  await runRemote(repo, ['fetch', place.remote, place.from]);
  return { ref, ...place };
}

function runRemote(repo, args) {
  const options = { location: vscode.ProgressLocation.Window, title: `Git ${args[0]}…` };
  return vscode.window.withProgress(options, () => git.run(repo, args));
}

/** Messages with buttons wait for the user, so the action does not wait for them. */
function inBackground(work) {
  work.catch((error) => vscode.window.showErrorMessage(inOneLine(error)));
}

/** shared: the remote copy moved too, from "was" to "now", so it goes back first. */
async function offerUndo(repo, ref, text, { before, after, shared }, keepsFiles) {
  const choice = await vscode.window.showInformationMessage(text, 'Undo');
  if (choice !== 'Undo') return;
  if (shared) {
    if ((await tipOf(repo, ref.full)) !== after) throw new Error('The branch has newer commits, so this can no longer be undone here.');
    await moveRemote((args) => runRemote(repo, args), shared, shared.now, shared.was);
  }
  await undoPick(repo, ref.full, before, after, keepsFiles);
  if (ref.isNew) await git.run(repo, ['branch', '-D', '--', ref.name]);
  vscode.window.showInformationMessage(`Undone. ${shared ? `${ref.name} and ${shared.name} are` : `${ref.name} is`} back to how ${shared ? 'they were' : 'it was'}.`);
}

/** Do the pick again where the branch lives, and leave the conflicts there to be fixed. Returns false when the user does not want to. */
async function offerToFix(repo, ref, shas, files) {
  const elsewhere = await folderOf(repo, ref.full);
  const isHere = ref.current;
  const button = isHere ? 'Fix Conflicts' : elsewhere ? 'Open Its Folder and Fix' : `Switch to ${ref.name} and Fix`;
  const names = files.slice(0, 5).join('\n') + (files.length > 5 ? `\nand ${files.length - 5} more` : '');
  if (!(await confirm(`${shas.length === 1 ? 'This commit conflicts' : 'These commits conflict'} with ${ref.name}. Nothing was changed.`, button, names))) return false;
  if (!isHere && !elsewhere) await git.run(repo, ['checkout', ref.name, '--']);
  const folder = elsewhere ?? repo;
  await git.run(folder, await pickArguments(repo, shas, ref.full)).catch(() => {}); // it stops on the conflicts we expect
  if (!isHere && elsewhere) await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(folder), { forceNewWindow: true });
  else await vscode.commands.executeCommand('myCommitGraph.open'); // the bar in the graph lists the files
  return true;
}

/** The local branch for a branch. isNew: it is only on the remote, so it has to be made first. */
async function localFor(repo, ref) {
  if (ref.kind === 'branch') return ref;
  const name = ref.name.split('/').slice(1).join('/');
  if (name.startsWith('-')) throw new Error('Names that start with "-" are not supported.');
  const full = `refs/heads/${name}`;
  return (await git.getRefs(repo)).find((r) => r.full === full) ?? { name, full, kind: 'branch', current: false, isNew: true };
}

/** Words about pushing, or nothing in a repository without a remote. */
const ifRemote = async (repo, words) => ((await git.hasRemote(repo)) ? words : '');

/** Say what happened after going on with a cherry-pick. */
async function afterPick(repo, result) {
  if (result === 'next') return 'The next commit of this cherry-pick is waiting now.';
  if (result === 'empty') return 'Nothing is left to add. Skip this commit, or cancel.';
  const { branch } = await git.getHead(repo);
  return branch ? `Added to ${branch}.${await ifRemote(repo, ' It is not pushed yet.')}` : 'Added the commit.';
}

const revert = (repo, sha) => runOrAbort(repo, ['revert', '--no-edit', sha], `Reverted ${git.short(sha)}.`);

/** A commit that is on the remote too can go in both places, or only here. Returns 'both', 'here', 'revert', or nothing when the list was closed. */
async function askWhere({ branch, subject, newer }, { name, canFollow }) {
  const revertInstead = { where: 'revert', label: 'Revert instead', description: 'Safe for your team. Keeps the commit, and adds a new one that undoes it.' };
  const both = { where: 'both', label: `From ${branch} and ${name}`, description: 'Gone for everyone. Your team may need to update their branches.' };
  const here = { where: 'here', label: `From ${branch} only`, description: newer || !canFollow ? `Stays on the remote. ${branch} and ${name} then have different commits.` : 'Stays on the remote. You will see it as "1 to pull".' };
  const places = [...(canFollow ? [both] : []), here];
  const choice = await vscode.window.showQuickPick(git.MAIN_BRANCHES.has(branch) ? [revertInstead, ...places] : [...places, revertInstead], {
    title: `Delete "${subject}"`, placeHolder: canFollow ? `It is also on ${name}. Where do you want to delete it?` : `${name} has newer commits. Pull first to delete it there too.`,
  });
  return choice?.where;
}

const ACTIONS = {
  /** Copy commits (oldest first) onto a branch. It asks first, because a drop can land on the wrong branch. The tray has its own question. */
  async pickOnto(repo, { sha, shas = [sha], ref: full, isConfirmed }) {
    if (!shas.length) return;
    const wanted = await findRef(repo, full);
    if (wanted.kind === 'tag') throw new Error('A tag cannot get new commits. Choose a branch.');
    const ref = await localFor(repo, wanted);
    const subject = shas.length > 1 ? commits(shas.length) : `"${(await git.run(repo, ['show', '-s', '--format=%s', shas[0]])).trim()}"`;
    const warning = git.MAIN_BRANCHES.has(ref.name) ? `${ref.name} is a main branch. ` : '';
    const making = ref.isNew ? `It is only on the remote (${wanted.name}), so a branch is made on this computer first. ` : '';
    if (!isConfirmed && !(await confirm(`Cherry-pick onto ${ref.name}?`, 'Cherry-Pick', `${subject}\n\n${warning}${making}${await ifRemote(repo, 'Nothing is pushed.')}`.trim()))) return;
    if (ref.isNew) await git.run(repo, ['branch', '--track', ref.name, wanted.full]);
    const removeNew = async () => { if (ref.isNew) await git.run(repo, ['branch', '-D', '--', ref.name]); };
    const result = await pickOnto(repo, shas, ref.full).catch(async (error) => { await removeNew(); throw error; });
    if (result.status === 'already') {
      await removeNew();
      vscode.window.showInformationMessage(`${ref.name} already has ${shas.length === 1 ? 'this change' : 'these changes'}.`);
    } else if (result.status === 'conflict') inBackground(offerToFix(repo, ref, shas, result.files).then((isFixing) => (isFixing ? undefined : removeNew())));
    else inBackground(offerUndo(repo, ref, `Added ${subject} to ${ref.name}.${await ifRemote(repo, ' It is not pushed yet.')}`, result));
  },
  async pickOntoBranch(repo, { sha }) {
    const [{ local, remote }, recent] = await Promise.all([getBranches(repo), recentPicks(repo)]);
    const names = new Set(local.map((branch) => branch.name));
    const onlyRemote = remote.filter((branch) => !names.has(branch.name.split('/').slice(1).join('/')));
    // The current branch, the ones you picked onto lately, then the newest work.
    const rank = ({ current, full }) => (current ? -1 : recent.includes(full) ? recent.indexOf(full) : Infinity);
    const items = [...local, ...onlyRemote].sort((a, b) => (rank(a) === rank(b) ? b.time - a.time : rank(a) - rank(b)))
      .map((branch) => ({ label: branch.name, description: [branch.current && 'current', !branch.isLocal && 'only on the remote', branch.age].filter(Boolean).join(' · '), full: branch.full }));
    const choice = await vscode.window.showQuickPick(items, { title: 'Cherry-pick onto which branch?', placeHolder: 'Type a part of the name' });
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
    const local = await localFor(repo, ref);
    await git.run(repo, local.isNew ? ['checkout', '--track', '-b', local.name, ref.name] : ['checkout', local.name, '--']);
    return `Switched to ${local.name}.`;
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
      return revert(repo, sha);
    }
  },
  finishPick: async (repo, { sha }) => afterPick(repo, await finishPick(repo, sha)),
  /** One side deleted the file, or it is not text, so there are no lines to join. */
  async chooseVersion(repo, { sha, path: file }) {
    const { ours, theirs } = await sidesOf(repo, sha, file);
    const { branch } = await git.getHead(repo);
    const [us, name] = [branch ?? 'Your side', path.basename(file)];
    const ask = (message, detail, ...buttons) => vscode.window.showWarningMessage(message, { modal: true, detail: `${file}\n\n${detail}` }, ...buttons);
    if (ours && theirs) {
      const choice = await ask(`Which version of ${name} do you want?`, 'Git cannot join the two versions of this file.', 'Keep Branch Version', 'Use Commit Version');
      if (!choice) return undefined;
      await settle(repo, file, choice === 'Use Commit Version' ? 'theirs' : 'ours');
      return choice === 'Use Commit Version' ? `Used the commit's version of ${name}.` : `Kept your branch's version of ${name}.`;
    }
    const canKeep = ours || theirs;
    const why = !canKeep ? 'Both sides deleted or renamed this file.' : theirs ? `${us} deleted this file, and the commit changed it.` : `The commit deletes this file, and ${us} changed it.`;
    const choice = await ask(canKeep ? `Keep or delete ${name}?` : `Delete ${name}?`, why, ...(canKeep ? ['Keep File', 'Delete File', 'Open File'] : ['Delete File']));
    const onDisk = path.join(repo, file);
    const isOnDisk = await fs.access(onDisk).then(() => true, () => false);
    if (choice === 'Delete File') {
      await settle(repo, file, 'none');
      return `Deleted ${name}.`;
    }
    if (choice === 'Open File' && !isOnDisk) throw new Error(`${name} is not in your folder now. Keep it to get it back.`);
    if (choice === 'Open File') return void (await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(onDisk), { preview: false }));
    if (choice !== 'Keep File') return undefined;
    await settle(repo, file, isOnDisk ? 'file' : theirs ? 'theirs' : 'ours');
    return `Kept ${name}.`;
  },
  async skipPick(repo, { sha }) {
    return (await skipPick(repo, sha)) === 'next' ? afterPick(repo, 'next') : 'Skipped. The branch already had this change.';
  },
  async cancelPick(repo, { sha }) {
    if (await confirm('Cancel this cherry-pick?', 'Cancel Cherry-Pick', 'The branch goes back to how it was. What you did to fix the conflicts is lost.')) {
      await cancelPick(repo, sha);
      return 'Cancelled the cherry-pick. The branch is as it was.';
    }
  },
  /** Take a commit out of the branch you are on, or the newest one out of another local branch (ref). */
  async deleteCommit(repo, { sha, ref: full }) {
    const other = full && (await findRef(repo, full));
    if (other && other.kind !== 'branch') throw new Error('Only a local branch can lose a commit here.');
    const plan = await planDelete(repo, sha, other?.current ? undefined : other);
    const { branch, newer, subject, remotes, isOther } = plan;
    const ref = { name: branch, full: plan.full };
    const upstream = await planRemote(repo, sha, plan, await remoteOf(repo, { kind: 'branch', full: plan.full }));
    const where = upstream ? await askWhere(plan, upstream) : 'here';
    if (where === 'revert') {
      if (!isOther) return revert(repo, sha);
      const result = await revertOn(repo, sha, plan.full);
      return void inBackground(offerUndo(repo, ref, `Added a commit to ${branch} that undoes "${subject}". It is not pushed yet.`, result));
    }
    if (!where) return undefined;
    const shared = where === 'both' ? upstream : null;
    const places = shared ? `${branch} and ${shared.name}` : branch;
    const others = remotes.filter((name) => name !== shared?.name);
    const detail = [
      isOther ? 'You stay on your branch, and your files do not change.' : `Its changes are removed from your files, or stay there as uncommitted changes if you keep them.${newer ? ` The ${newer === 1 ? 'newer commit stays, but gets a new ID' : `${newer} newer commits stay, but get new IDs`}.` : ''}`,
      shared && `This changes the history of ${shared.name} for everyone. It stops when somebody pushed in the meantime.`,
      git.MAIN_BRANCHES.has(branch) && `${branch} is a main branch.`,
      !upstream && others.length > 0 && `This commit is already on the remote (${others.slice(0, 3).join(', ')}${others.length > 3 ? ` and ${others.length - 3} more` : ''}). It stays there until you force push, which can disrupt your team. Revert is the safe choice.`,
      shared && others.length > 0 && `It stays in ${others.slice(0, 3).join(', ')}${others.length > 3 ? ` and ${others.length - 3} more` : ''}.`,
    ].filter(Boolean).join('\n\n');
    const choice = await vscode.window.showWarningMessage(`Delete "${subject}" from ${places}?`, { modal: true, detail }, 'Delete Commit', ...(isOther ? [] : ['Delete, Keep Changes']), ...(!upstream && !isOther && remotes.length ? ['Revert Instead'] : []));
    if (choice === 'Revert Instead') return revert(repo, sha);
    if (!choice) return undefined;
    const keepsFiles = choice === 'Delete, Keep Changes';
    const result = shared || isOther ? await deleteInPlaces(repo, sha, plan, { shared, keepsFiles, push: (args) => runRemote(repo, args), keepingWork })
      : keepsFiles ? await deleteKeepingChanges(repo, sha, plan) : await keepingWork(repo, () => deleteCommit(repo, sha, plan));
    inBackground(offerUndo(repo, ref, `Deleted "${subject}" from ${places}.${keepsFiles ? ' Its changes are now uncommitted.' : ''}`, result, keepsFiles));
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
  /** Pull only the older part of what waits: this commit and everything before it. */
  async pullTo(repo, { sha, keepWork }) {
    if (keepWork) return `${await keepingWork(repo, () => ACTIONS.pullTo(repo, { sha }))} Your changes are back.`;
    if (await countIn(repo, `@{upstream}..${sha}`) !== 0) throw new Error('That commit is not on the remote copy of your branch.');
    const count = await countIn(repo, `HEAD..${sha}`);
    if (!count) return 'Your branch already has that commit.';
    await git.run(repo, ['merge', '--ff-only', sha]);
    const waiting = await countIn(repo, 'HEAD..@{upstream}');
    return `Pulled ${commits(count)}.${waiting ? ` ${waiting} still to pull.` : ''}`;
  },
  async fetchBranch(repo, { ref: full }) {
    const { ref, tip } = await fetchOne(repo, full);
    const waiting = ref.kind === 'branch' && await countIn(repo, `${full}..${tip}`);
    return `Fetched ${ref.name}.${waiting ? ` ${commits(waiting)} to pull.` : waiting === 0 ? ' Nothing new to pull.' : ''}`;
  },
  /** Bring a branch up to date without switching to it. */
  async pullBranch(repo, { ref: full }) {
    const { ref, tip } = await fetchOne(repo, full);
    if (ref.kind !== 'branch') throw new Error('Only a local branch can be pulled.');
    if (ref.current) return pull(repo);
    const [behind, ahead] = [await countIn(repo, `${full}..${tip}`), await countIn(repo, `${tip}..${full}`)];
    if (behind === null) throw new Error(`${ref.name} could not be compared with its remote branch, so it was not pulled.`);
    if (!behind) return `${ref.name} is already up to date.`;
    if (ahead) {
      throw Object.assign(new Error(`${ref.name} and its remote branch both have new commits.`), { text: 'Nothing was changed. Check out the branch, then pull, to merge them.', fix: { label: `Check Out ${ref.name}`, name: 'checkoutRef', ref: full } });
    }
    const folder = await folderOf(repo, full);
    if (folder) await git.run(folder, ['merge', '--ff-only', tip]); // it is open in another folder, so its files move along
    else await git.run(repo, ['fetch', '.', `${tip}:${full}`]); // this only ever moves a branch forward
    return `Pulled ${commits(behind)} into ${ref.name}. You are still on your branch.`;
  },
  async pushBranch(repo, { ref: full }) {
    const ref = await findRef(repo, full);
    if (ref.kind !== 'branch') throw new Error('Only a local branch can be pushed.');
    const place = await remoteOf(repo, ref);
    if (!place) return publish(repo, ref.name);
    if (!(await confirm(`Push ${ref.name}?`, 'Push', `Repository: ${path.basename(repo)}`))) return undefined;
    const waiting = await countIn(repo, `${place.tip}..${full}`);
    await runRemote(repo, ['push', place.remote, `${full}:${place.from}`]);
    return waiting ? `Pushed ${commits(waiting)} of ${ref.name}.` : `Pushed ${ref.name}.`;
  },
  openSourceControl: async () => void (await vscode.commands.executeCommand('workbench.view.scm')),
  async push(repo) {
    const { branch } = await git.getHead(repo);
    if (!branch) throw new Error('Check out a branch before you push.');
    const upstream = (await git.run(repo, ['for-each-ref', '--format=%(upstream)', `refs/heads/${branch}`])).trim();
    if (!upstream) return publish(repo, branch);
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
  for (const sha of [target.sha, ...(target.shas ?? [])]) if (sha !== undefined) git.assertSha(sha);
  return ACTIONS[name](repo, target);
}

module.exports = { runAction };
