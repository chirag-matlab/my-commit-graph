'use strict';
const path = require('node:path');
const vscode = require('vscode');
const git = require('./git');
const { findRepos } = require('./repos');

const REFRESH_DELAY_MS = 400;

/** Repositories the built-in Git extension already knows. Some can be outside the open folders. */
function knownRepos() {
  const builtIn = vscode.extensions.getExtension('vscode.git');
  if (!builtIn?.isActive || !builtIn.exports?.enabled) return [];
  return builtIn.exports.getAPI(1).repositories.map((r) => r.rootUri.fsPath);
}

/** The one place that knows which repositories to offer, which one is open, and when it changes. */
class RepoStore {
  constructor(context) {
    this.context = context;
    this.repo = null;
    this.all = null;
    this.watchers = [];
    this.changes = new vscode.EventEmitter();
    this.onDidChange = this.changes.event;
    context.subscriptions.push(this.changes, { dispose: () => this.stopWatching() }, vscode.workspace.onDidChangeWorkspaceFolders(() => {
      this.all = null;
      this.changes.fire();
    }));
  }

  /** The repositories to offer: the ones the user picked, or all of them. */
  async list() {
    const { workspaceState, globalState } = this.context;
    if (!this.all?.length) {
      const folders = (vscode.workspace.workspaceFolders ?? []).filter((f) => f.uri.scheme === 'file').map((f) => f.uri.fsPath);
      this.all = await findRepos(folders, knownRepos());
      // A window without a repository of its own offers the one used last.
      if (!this.all.length) this.all = await findRepos([], globalState.get('repos', []));
    }
    const picked = workspaceState.get('repos', []);
    const shown = this.all.filter((root) => picked.includes(root));
    return shown.length ? shown : this.all;
  }

  /** Open the wanted repository, or else the one used last here, or else the first. */
  async open(wanted = this.repo) {
    const { workspaceState, globalState } = this.context;
    const shown = await this.list();
    if (!shown.length) throw new Error('No Git repository found. Open a folder that has one.');
    const repo = [wanted, workspaceState.get('repo')].find((root) => shown.includes(root)) ?? shown[0];
    if (repo !== this.repo) {
      this.repo = repo;
      workspaceState.update('repo', repo);
      globalState.update('repos', [repo]);
      this.changes.fire();
    }
    await this.watch(shown);
    return { repo, shown };
  }

  async choose() {
    this.all = null; // look again, so a new clone shows up
    const shown = await this.list();
    const items = this.all.map((root) => ({
      label: path.basename(root), description: path.dirname(root), root, picked: shown.length < this.all.length && shown.includes(root),
    }));
    const choice = await vscode.window.showQuickPick(items, {
      canPickMany: true, title: 'Repositories to show', placeHolder: 'Tick the ones you work on. Tick none to show all.',
    });
    if (!choice) return;
    await this.context.workspaceState.update('repos', choice.map((item) => item.root));
    this.changes.fire();
  }

  /** Notice changes in every repository on offer, since the sidebar lists them all. */
  async watch(repos) {
    const key = repos.join('\n');
    if (key === this.watched) return;
    this.stopWatching();
    this.watched = key;
    const found = await Promise.all(repos.map((repo) =>
      git.run(repo, ['rev-parse', '--absolute-git-dir', '--path-format=absolute', '--git-common-dir']).catch(() => '')));
    if (key !== this.watched) return; // the list changed again while Git answered
    const changed = (uri) => {
      if (uri.path.endsWith('.lock')) return;
      clearTimeout(this.timer); // one Git command touches several files
      this.timer = setTimeout(() => this.changes.fire(), REFRESH_DELAY_MS);
    };
    this.watchers = [...new Set(found.join('\n').split('\n').filter(Boolean))].map((dir) => {
      const pattern = new vscode.RelativePattern(vscode.Uri.file(dir), '{HEAD,CHERRY_PICK_HEAD,index,packed-refs,refs/**}');
      const watcher = vscode.workspace.createFileSystemWatcher(pattern);
      watcher.onDidChange(changed);
      watcher.onDidCreate(changed);
      watcher.onDidDelete(changed);
      return watcher;
    });
  }

  stopWatching() {
    clearTimeout(this.timer);
    this.watchers.forEach((watcher) => watcher.dispose());
    this.watchers = [];
  }
}

module.exports = { RepoStore };
