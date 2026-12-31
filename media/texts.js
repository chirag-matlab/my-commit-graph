/** What each button and menu item says about itself: title, key, text (what it does) and note (what stays the same, or comes first). */

/** The key for choosing several things: Cmd on a Mac, Ctrl on Windows and Linux. */
export const MANY_KEY = /mac|darwin/i.test(globalThis.navigator?.platform ?? '') ? 'Cmd' : 'Ctrl';

const BUTTONS = {
  fetch: { title: 'Fetch', key: 'f', text: 'Looks for new commits on the remote.', note: 'Your files and your own branches do not change.' },
  compact: { title: 'Compact view', key: 'v', text: 'One line for each commit, so more fit on the screen.', note: 'Click to change to Timeline.' },
  timeline: { title: 'Timeline view', key: 'v', text: 'Commits are grouped by day, with two lines for each one.', note: 'Click to change to Compact.' },
  repo: { title: 'Repository', text: 'Which project the graph shows.' },
  branch: { title: 'Branches to show', key: 'b', text: 'Show all branches, the one you are on, or any other.', note: 'You stay on your branch.' },
  search: { title: 'Search', key: '/', text: 'Type words or a commit ID. You can also use author:ann, file:app.js or change:code.' },
  previous: { title: 'Previous match', key: 'N' },
  next: { title: 'Next match', key: 'n' },
  more: { title: 'More' , text: 'Filters, repositories and keyboard shortcuts.' },
  moreFiltered: { title: 'More', text: 'Merge commits are hidden.', note: 'Open this menu to show them again.' },
  mine: { title: 'My branch commits', key: 'm', text: 'Shows only the commits made since this branch was created.' },
  merges: { title: 'Hide merges', key: 'h', text: 'Hides the commits that only join two branches.', note: 'Nothing is deleted.' },
  hover: { title: "Don't scroll on hover", text: 'The graph stays where it is when you point at a commit.', note: 'Click a commit to scroll sideways to its dot.' },
  finishPick: { title: 'Finish Cherry-Pick', text: 'Adds the commit to your branch, with your fixes.', note: 'Nothing is pushed.' },
  skipPick: { title: 'Skip', text: 'Leaves this commit out, because it would change nothing.' },
  cancelPick: { title: 'Cancel the cherry-pick', text: 'Puts the branch back to how it was.', note: 'You confirm first. Your fixes for the conflicts are lost.' },
  chooseVersion: { title: 'Choose what to keep', text: 'One side deleted this file, or it is not text, so there are no lines to fix.', note: 'You choose first. Nothing is committed yet.' },
  fixConflict: { title: 'Fix in Editor', text: 'Opens the file with its conflicts marked. Save it when they are fixed.' },
  compareTwo: { title: 'Compare These Two', text: 'Shows what changed between the two commits.', note: 'This empties the tray. Nothing is cherry-picked.' },
  closeTray: { title: 'Close', key: 'Esc', text: 'Empties the tray. Nothing was changed.' },
  repos: { title: 'Choose repositories', key: 'r', text: 'Choose which repositories the lists show.' },
  keys: { title: 'Keyboard shortcuts', key: '?', text: 'Shows every key you can use here.' },
  tour: { title: 'Take the tour', text: 'Shows what you can do here, in less than a minute.' },
  top: { title: 'Go to the newest commit', key: 't' },
  close: { title: 'Close', key: 'Esc' },
  copyId: { title: 'Copy the commit ID', key: 'c', text: 'Copies the full ID.' },
  copyThisId: { title: 'Copy this ID', text: 'Copies the full ID.' },
  copies: { title: 'Same work, stored more than once', text: 'Shows the ID and branch of each commit.', note: 'A cherry-pick or a rebase makes such copies.' },
  list: { title: 'Files as a list', key: 'l', text: 'Click to show them in folders.' },
  tree: { title: 'Files in folders', key: 'l', text: 'Click to show them as a list.' },
  openInTab: { title: 'Open in Tab', text: 'Opens these changes in a tab of the editor.' },
  resize: { title: 'Drag to resize' },
};

const commits = (count) => `${count} ${count === 1 ? 'commit' : 'commits'}`;

/** waiting: commits this button would move, alsoWaiting: commits on the other side. Either can be unknown. */
export function buttonTip(name, { waiting, alsoWaiting } = {}) {
  if (name === 'pull') {
    return {
      title: 'Pull',
      text: waiting ? `Brings the ${waiting} waiting ${waiting === 1 ? 'commit' : 'commits'} into your branch.` : 'Brings new commits from the remote into your branch.',
      note: alsoWaiting && waiting ? 'Git refuses when both sides have new commits. Nothing is lost.' : 'Your files are updated.',
    };
  }
  if (name === 'push') {
    return {
      title: 'Push',
      text: waiting ? `Sends your ${commits(waiting)} to the remote, so your team can see ${waiting === 1 ? 'it' : 'them'}.` : 'Sends your commits to the remote, so your team can see them.',
      note: alsoWaiting && waiting ? 'Git refuses until you have the new commits from the remote.' : 'You confirm first. Your files do not change.',
    };
  }
  return BUTTONS[name];
}

const MENU = {
  checkoutRef: { text: 'Switches your files to this branch or tag.', note: 'Git refuses when that would overwrite unsaved work.' },
  merge: { text: 'Adds the commits of that branch to the one you are on.', note: 'You confirm first. Nothing is pushed.' },
  deleteBranch: { text: 'Removes the branch from this computer.', note: 'You confirm first. Git refuses when it has work that is not merged.' },
  pullTo: { text: 'Brings this commit and the older ones that wait into your branch. Newer ones keep waiting.', note: 'Your files are updated.' },
  checkoutCommit: { text: 'Shows your files as they were at this commit.', note: 'You confirm first. You are then not on any branch.' },
  createBranch: { text: 'Makes a branch that starts at this commit, and switches to it.', note: 'You type the name first.' },
  createTag: { text: 'Gives this commit a fixed name, such as v1.0.0.', note: 'You type the name first. Nothing is pushed.' },
  cherryPick: { text: 'Adds a copy of this commit to the branch you are on.', note: 'You confirm first. Nothing is pushed.' },
  pickOntoBranch: { text: 'Adds a copy of this commit to another branch.', note: 'You choose the branch and confirm. You stay on your branch.' },
  revert: { text: 'Adds a new commit that undoes this one.', note: 'You confirm first. The old commit stays in the history.' },
  deleteCommit: { text: 'Takes this commit and its changes out of your branch. Newer commits get new IDs.', note: 'You confirm first, and can undo it.' },
  deleteElsewhere: { text: 'Takes the newest commit out of that branch. You stay on your branch, and your files do not change.', note: 'You confirm first, and can undo it.' },
  rebase: { text: 'Moves the commits of your branch on top of this one. Their IDs change.', note: 'You confirm first.' },
  reset: { text: 'Moves your branch to this commit. Newer commits leave the branch.', note: 'You choose what happens to your files, and confirm.' },
  stashSave: { text: 'Puts all your changes aside, and gives you clean files.', note: 'You can apply them again later.' },
  stashApply: { text: 'Puts these changes back into your files.', note: 'The stash stays in the list.' },
  stashDrop: { text: 'Deletes these saved changes.', note: 'You confirm first. This cannot be undone.' },
  copyId: { text: 'Copies the full ID of this commit.' },
  copyMessage: { text: 'Copies the first line of the message.' },
  openChanges: { text: 'Opens the changes of this file side by side.' },
  openFile: { text: 'Opens the file as it is now.' },
  copyPath: { text: 'Copies the path of the file inside the project.' },
};

export const menuTip = (action, title) => ({ title, ...MENU[action] });
