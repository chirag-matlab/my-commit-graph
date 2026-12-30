'use strict';
const path = require('node:path');
const vscode = require('vscode');
const git = require('./git');
const { inOneLine } = require('./errors');
const lists = require('./lists');
const { getBase } = require('./compare');
const { unfinishedPick } = require('./unfinished');
const { getBranches, groupBranches, waitsFor, describe } = require('./branches');

const PAGE = 20;
const COMMIT_TYPE = 'application/vnd.my-commit-graph.commit';
const { None, Collapsed, Expanded } = vscode.TreeItemCollapsibleState;
const icon = (name, color) => new vscode.ThemeIcon(name, color && new vscode.ThemeColor(color));
const STATE_SCHEME = 'my-commit-graph-state';
const FILE_SCHEME = 'my-commit-graph-icon';
const STATE_COLORS = {
  pull: 'charts.orange', push: 'charts.green', gone: 'disabledForeground', changed: 'gitDecoration.modifiedResourceForeground',
  newFile: 'gitDecoration.addedResourceForeground', deletedFile: 'gitDecoration.deletedResourceForeground',
};
const FILE_STATES = { A: 'newFile', D: 'deletedFile' };
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

/*
 * A node is { id, label, description, tooltip, icon, context, children, ... }.
 * "children" is a list, or a function that asks Git when the node is opened.
 * "target" is what a Git action gets, "text" is what Copy copies. Every node also gets the "repo" it belongs to.
 */

function fileNode(repo, details, file, id) {
  const folder = path.dirname(file.path);
  return {
    id: `${id}/${file.path}`, label: path.basename(file.path), tooltip: file.path, context: 'file', text: file.path,
    description: [file.status, folder === '.' ? '' : folder].filter(Boolean).join(' · '), file: file.path,
    command: ['openFile', { repo, base: details.base, sha: details.sha, file }], state: FILE_STATES[file.status],
  };
}

const filesOf = (repo, sha, id) => async () => {
  const details = await git.getDetails(repo, sha);
  return details.files.length ? details.files.map((file) => fileNode(repo, details, file, id)) : [{ id: `${id}/none`, label: 'No changed files' }];
};

function commitNode(repo, commit, parentId) {
  const id = `${parentId}/${commit.sha}`;
  return {
    id, label: commit.subject, icon: icon(commit.isMerge ? 'git-merge' : 'git-commit'), context: 'commit',
    description: [...commit.refs, commit.author, commit.age].join(' · '),
    tooltip: `${commit.subject}\n${commit.author}, ${commit.age}\n${commit.sha}`,
    target: { sha: commit.sha }, text: commit.sha, children: filesOf(repo, commit.sha, id),
  };
}

/** The rows of a comparison: commits on each side, then the files that changed. */
/** The words and the icon in one color, or grey when there is nothing to see. */
const colored = (name, state) => ({ state: state || 'gone', icon: icon(name, STATE_COLORS[state || 'gone']) });

async function comparisonNodes(view, repo, base, head, id) {
  const { ahead, behind, details } = await lists.compareRefs(repo, base.full, head.full);
  const { files } = details;
  return [
    { id: `${id}/ahead`, label: `${plural(ahead, 'commit')} only in ${head.name}`, ...colored('arrow-up', ahead && 'push'), children: ahead ? view.commits(repo, [head.full, `^${base.full}`], `${id}/ahead`) : undefined },
    { id: `${id}/behind`, label: `${plural(behind, 'commit')} only in ${base.name}`, ...colored('arrow-down', behind && 'pull'), children: behind ? view.commits(repo, [base.full, `^${head.full}`], `${id}/behind`) : undefined },
    {
      id: `${id}/files`, label: plural(files.length, 'changed file'), description: `since ${head.name} split from ${base.name}`, ...colored('files', files.length && 'changed'),
      children: files.length ? files.map((file) => fileNode(repo, details, file, `${id}/files`)) : undefined,
    },
  ];
}

/** "Compare with stage", ready to open under a branch. */
function compareNode(view, repo, base, head, id) {
  if (!base || base.full === head.full) return [];
  return [{
    id: `${id}/compare`, label: `Compare with ${base.name}`, icon: icon('git-compare', 'charts.blue'), context: 'comparison',
    children: () => comparisonNodes(view, repo, base, head, `${id}/compare`),
  }];
}

/** What a branch can do with the remote. The menus in package.json look for these words after the kind of branch. */
function remoteActions(branch) {
  if (!branch.isLocal) return '.fetch';
  if (branch.upstream && !branch.gone) return `.fetch.pull${branch.ahead ? '.push' : ''}`;
  return branch.noRemote ? '' : '.push';
}

function branchNode(view, repo, { branch, label }, id) {
  const state = waitsFor(branch);
  const tooltip = [branch.name, `Last commit: ${branch.age}`,
    branch.upstream && `Remote: ${branch.upstream}${branch.gone ? ' (deleted)' : ''}`,
    branch.behind && `${plural(branch.behind, 'commit')} to pull`, branch.ahead && `${plural(branch.ahead, 'commit')} to push`];
  return {
    id: `${id}/${branch.full}`, label, description: describe(branch), tooltip: tooltip.filter(Boolean).join('\n'),
    icon: icon(branch.current ? 'check' : 'git-branch', STATE_COLORS[state]), state, text: branch.name, target: { ref: branch.full, sha: branch.sha },
    context: (branch.current ? 'currentBranch' : branch.isLocal ? 'localBranch' : 'remoteBranch') + remoteActions(branch),
    graph: { repo, filter: branch.current ? 'current' : branch.full }, // a click opens the row, and the button on it opens the graph
    children: async () => {
      const base = await getBase(view.store, repo, await getBranches(repo));
      return [...compareNode(view, repo, base, branch, `${id}/${branch.full}`), ...(await view.commits(repo, [branch.full], `${id}/${branch.full}`)())];
    },
  };
}

const branchNodes = (view, repo, nodes, id) => nodes.map((node) => (node.branch
  ? branchNode(view, repo, node, id)
  : { id: `${id}/folder:${node.label}`, label: node.label, description: String(node.children.length), icon: icon('folder'), children: branchNodes(view, repo, node.children, id) }));

/** A cherry-pick that waits: its files to fix, with buttons to finish or cancel it. */
async function pickNodes(view, repo) {
  const pick = await unfinishedPick(repo);
  if (pick) view.picks.add(repo); else view.picks.delete(repo);
  if (!pick) return [];
  const { sha, left, isEmpty, subject } = pick;
  const [state, text] = left.length ? ['pickConflict', plural(left.length, 'conflict')] : isEmpty ? ['pickEmpty', 'nothing to add'] : ['pickReady', 'ready to finish'];
  return [{
    id: `pick:${sha}`, label: `Cherry-pick: ${text}`, description: subject, tooltip: `${subject}\nRight-click to finish or cancel it.`, target: { sha }, context: state, isOpen: true,
    ...(left.length ? { icon: icon('warning', 'charts.orange'), state: 'pull' } : { icon: icon('check', 'charts.green'), state: 'push' }),
    children: left.length ? left.map((file) => ({
      id: `pick:${sha}/${file.path}`, label: path.basename(file.path), file: file.path, tooltip: file.path, state: 'deletedFile',
      description: file.state === 'choose' ? 'choose what to keep' : 'click to fix',
      command: [file.state === 'choose' ? 'chooseVersion' : 'openConflict', { repo, context: 'pickFile', target: { sha, path: file.path } }],
    })) : undefined,
  }];
}

/** What the sidebar shows for each section. */
const SECTIONS = {
  async compare(view, repo) {
    const { comparison } = view.store;
    if (comparison?.repo !== repo) return [];
    const { base, head } = comparison;
    view.notes.compare = `${head.name} with ${base.name}`;
    return comparisonNodes(view, repo, base, head, `comparison:${base.full}:${head.full}`);
  },
  async commits(view, repo) {
    const branches = await getBranches(repo);
    const { local } = branches;
    const current = local.find((branch) => branch.current);
    view.notes.commits = current?.name ?? 'no branch';
    const waiting = current && [current.behind && `${current.behind} to pull`, current.ahead && `${current.ahead} to push`].filter(Boolean).join(', ');
    const text = !current ? 'Not on a branch' : current.gone ? `${current.upstream} was deleted` : !current.upstream ? (current.noRemote ? 'Only on this computer' : 'Not pushed yet') : waiting || 'Up to date';
    const state = current && waitsFor(current);
    const status = {
      id: 'status', label: text, description: current?.upstream, state,
      icon: icon({ pull: 'cloud-download', push: 'cloud-upload' }[state] ?? 'cloud', STATE_COLORS[state]),
    };
    const { sha } = await git.getHead(repo);
    const compare = current ? compareNode(view, repo, await getBase(view.store, repo, branches), current, 'head') : [];
    return [...(await pickNodes(view, repo)), status, ...compare, ...(sha ? await view.commits(repo, ['HEAD'], 'head')() : [])];
  },
  async branches(view, repo) {
    const { local } = await getBranches(repo);
    view.notes.branches = String(local.length);
    return [...(await pickNodes(view, repo)), ...branchNodes(view, repo, groupBranches(local), 'local')];
  },
  async remotes(view, repo) {
    const [remotes, { remote }] = await Promise.all([lists.getRemotes(repo), getBranches(repo)]);
    view.notes.remotes = String(remotes.length);
    return remotes.map(({ name, address }) => {
      const branches = remote.filter((branch) => branch.name.startsWith(`${name}/`));
      return {
        id: `remote:${name}`, label: name, description: `${address} · ${plural(branches.length, 'branch').replace('branchs', 'branches')}`,
        icon: icon('cloud'), isOpen: remotes.length === 1, children: branchNodes(view, repo, groupBranches(branches, `${name}/`), `remote:${name}`),
      };
    });
  },
  async stashes(view, repo) {
    const stashes = await lists.getStashList(repo);
    view.notes.stashes = String(stashes.length);
    return stashes.map(({ sha, message, branch, age }) => ({
      id: `stash:${sha}`, label: message, description: [branch, age].filter(Boolean).join(' · '), tooltip: `${message}\nMade on ${branch}, ${age}`,
      icon: icon('archive'), context: 'stash', target: { sha }, text: message, children: filesOf(repo, sha, `stash:${sha}`),
    }));
  },
  async tags(view, repo) {
    const tags = await lists.getTags(repo);
    view.notes.tags = String(tags.length);
    return tags.map(({ full, name, sha, age, subject }) => ({
      id: full, label: name, description: [age, subject].filter(Boolean).join(' · '), tooltip: `${name}\n${subject}\n${age}`,
      icon: icon('tag'), context: 'tag', target: { ref: full, sha }, text: name, children: view.commits(repo, [full], full),
    }));
  },
  async worktrees(view, repo) {
    const worktrees = await lists.getWorktrees(repo);
    view.notes.worktrees = String(worktrees.length);
    return worktrees.map(({ folder, name, sha, branch, isOpen, isMissing, changes }) => ({
      id: `worktree:${folder}`, label: name, tooltip: folder, text: folder, folder,
      description: [branch ?? git.short(sha), isMissing ? 'folder is missing' : changes && plural(changes, 'changed file')].filter(Boolean).join(' · '),
      icon: isMissing ? icon('warning', 'charts.red') : isOpen ? icon('check', 'charts.green') : icon('folder-library', changes ? 'charts.orange' : undefined),
      context: isMissing || isOpen ? 'closedWorktree' : 'worktree', children: view.commits(repo, [sha], `worktree:${folder}`),
    }));
  },
  async contributors(view, repo) {
    const people = await lists.getContributors(repo);
    view.notes.contributors = String(people.length);
    return people.map(({ email, name, age, count, isYou }) => ({
      id: `person:${email}`, label: isYou ? `${name} (you)` : name, description: `${plural(count, 'commit')} · ${age}`, tooltip: `${name}\n${email}`,
      icon: icon(isYou ? 'account' : 'person'), text: name, children: view.commits(repo, ['HEAD', '-F', `--author=<${email}>`], `person:${email}`),
    }));
  },
};

const inRepo = (repo, nodes) => nodes.map((node) => ({ ...node, repo }));

/** One list in the sidebar. The buttons above it choose the section. */
class Sidebar {
  constructor(store) {
    this.store = store;
    this.notes = {};
    this.picks = new Set(); // the repositories where a cherry-pick waits
    this.limits = new Map();
    this.dragMimeTypes = [COMMIT_TYPE];
    this.dropMimeTypes = [COMMIT_TYPE];
    this.changes = new vscode.EventEmitter();
    this.onDidChangeTreeData = this.changes.event;
    this.panel = vscode.window.createTreeView('myCommitGraph.sidebar', { treeDataProvider: this, dragAndDropController: this, showCollapseAll: false });
    store.onDidChange(() => this.changes.fire());
    this.show(store.context.workspaceState.get('section', 'branches'));
  }

  show(section) {
    this.section = section;
    this.panel.title = section === 'compare' ? 'Comparison' : section[0].toUpperCase() + section.slice(1);
    this.panel.description = '';
    vscode.commands.executeCommand('setContext', 'myCommitGraph.section', section);
    if (section !== 'compare') this.store.context.workspaceState.update('section', section); // a comparison ends with the window
    this.changes.fire();
  }

  handleDrag([node], data) {
    if (node.context === 'commit') data.set(COMMIT_TYPE, new vscode.DataTransferItem({ repo: node.repo, sha: node.target.sha }));
  }

  async handleDrop(node, data) {
    const commit = data.get(COMMIT_TYPE)?.value;
    if (!commit) return;
    if (!/Branch(\.|$)/.test(node?.context)) {
      vscode.window.showInformationMessage('Drop the commit on a branch to cherry-pick it.');
      return;
    }
    if (node.repo !== commit.repo) {
      vscode.window.showInformationMessage('That branch belongs to another repository.');
      return;
    }
    await vscode.commands.executeCommand('myCommitGraph.pickOnto', { ...node, target: { sha: commit.sha, ref: node.target.ref } });
  }

  /** Commits for a node, read when it is opened, with a "Load more" row when there are more. */
  commits(repo, selection, id) {
    return async () => {
      const key = `${repo}:${id}`;
      const limit = this.limits.get(key) ?? PAGE;
      const { commits, hasMore } = await lists.listCommits(repo, selection, limit);
      const more = { id: `${id}/more`, label: 'Load more', icon: icon('ellipsis'), command: ['loadMore', () => { this.limits.set(key, limit * 3); this.changes.fire(); }] };
      return [...commits.map((commit) => commitNode(repo, commit, id)), ...(hasMore ? [more] : [])];
    };
  }

  /** One row for each repository. Its lists are read when the row is opened. */
  repoNodes(shown, section) {
    return Promise.all(shown.map(async (repo) => {
      const { branch } = await git.getHead(repo);
      const isOpen = repo === this.store.repo;
      return {
        repo, id: `${section}:repo`, label: path.basename(repo), description: branch ?? 'no branch', tooltip: repo, context: 'repo', text: repo,
        icon: icon('repo', isOpen ? 'charts.green' : undefined), isOpen, children: () => SECTIONS[section](this, repo),
      };
    }));
  }

  async getChildren(node) {
    try {
      if (node) return inRepo(node.repo, typeof node.children === 'function' ? await node.children() : node.children);
      const { repo, shown } = await this.store.open();
      const { section } = this;
      const isMany = shown.length > 1 && section !== 'compare';
      const nodes = isMany ? await this.repoNodes(shown, section) : inRepo(repo, await SECTIONS[section](this, repo));
      if (section !== this.section) return []; // another button was pressed meanwhile, and its list is on the way
      this.panel.description = isMany ? `${shown.length} repositories` : [this.notes[section], path.basename(repo)].filter(Boolean).join(' · ');
      this.panel.message = nodes.length ? undefined : 'Nothing here.';
      return nodes;
    } catch (error) {
      if (node) return [{ repo: node.repo, id: `${node.id}/error`, label: inOneLine(error), icon: icon('error') }];
      this.panel.message = inOneLine(error);
      return [];
    }
  }

  getTreeItem(node) {
    const item = new vscode.TreeItem(node.label, !node.children ? None : node.isOpen ? Expanded : Collapsed);
    Object.assign(item, { id: `${node.repo}:${node.id}`, description: node.description, tooltip: node.tooltip ?? node.label, contextValue: node.context, iconPath: node.icon });
    if (node.file) {
      // This made-up address gives the icon of the file type, without the colors of your uncommitted changes.
      item.resourceUri = vscode.Uri.from({ scheme: FILE_SCHEME, path: `/${node.file}`, query: node.state ?? '' });
      item.iconPath = vscode.ThemeIcon.File;
    } else if (node.state) item.resourceUri = vscode.Uri.from({ scheme: STATE_SCHEME, path: `/${node.id}`, query: node.state });
    if (node.command) {
      const [name, argument] = node.command;
      item.command = { command: `myCommitGraph.${name}`, title: node.label, arguments: [argument] };
    }
    return item;
  }
}

/** The editor colors the text of a row only through its address, so the made-up ones carry the state. */
const stateColors = {
  provideFileDecoration(uri) {
    const color = [STATE_SCHEME, FILE_SCHEME].includes(uri.scheme) && STATE_COLORS[uri.query];
    return color ? { color: new vscode.ThemeColor(color) } : undefined;
  },
};

/** The repositories to choose from. With this second list, the editor shows the buttons of the first one only on hover. */
class RepoList {
  constructor(store) {
    this.store = store;
    this.changes = new vscode.EventEmitter();
    this.onDidChangeTreeData = this.changes.event;
    this.panel = vscode.window.createTreeView('myCommitGraph.repos', { treeDataProvider: this });
    store.onDidChange(() => this.changes.fire());
  }

  async getChildren(root) {
    if (root) return [];
    const { shown } = await this.store.open().catch(() => ({ shown: [] })); // the list above tells what is wrong
    return shown;
  }

  getTreeItem(root) {
    const isOpen = root === this.store.repo;
    const item = new vscode.TreeItem(path.basename(root));
    return Object.assign(item, {
      id: root, tooltip: root, description: isOpen ? 'open' : '', iconPath: isOpen ? icon('check', 'charts.green') : icon('repo'),
      command: { command: 'myCommitGraph.openRepo', title: 'Open', arguments: [root] },
    });
  }
}

module.exports = { Sidebar, RepoList, stateColors, SECTION_NAMES: Object.keys(SECTIONS) };
