'use strict';
const path = require('node:path');
const vscode = require('vscode');
const git = require('./git');
const { runAction } = require('./actions');
const { explain } = require('./errors');
const { codeColors } = require('./theme');
const { recentPicks } = require('./pick');
const { unfinishedPick } = require('./unfinished');
const { readLast, keepLast } = require('./lastGraph');

const VIEW_TYPE = 'myCommitGraph';
const FILE_SCHEME = 'my-commit-graph';
const REFRESH_DELAY_MS = 400;
const PAGE = 1000;
const MAX_ROWS = 200_000;
const SHOWS_PROGRESS = new Set(['action', 'openFile', 'openOnDisk', 'diff', 'chooseRepos']);

class GraphPanel {
  static current;

  /** Open the graph. A target ({ repo, filter, sha }) also chooses what it shows. */
  static show(context, store, target) {
    if (GraphPanel.current) {
      GraphPanel.current.panel.reveal();
      if (target) GraphPanel.current.go(target);
      return;
    }
    const panel = vscode.window.createWebviewPanel(VIEW_TYPE, 'My Commit Graph', vscode.ViewColumn.Active, {
      retainContextWhenHidden: true, // without this the page is rebuilt, and blank, on every return to the tab
    });
    new GraphPanel(panel, context, store).target = target;
  }

  constructor(panel, context, store) {
    GraphPanel.current = this;
    this.panel = panel;
    this.store = store;
    const media = vscode.Uri.joinPath(context.extensionUri, 'media');
    panel.webview.options = { enableScripts: true, localResourceRoots: [media] };
    panel.iconPath = vscode.Uri.joinPath(media, 'icon.png');
    panel.webview.html = pageHtml(panel.webview, media, 'graph');

    const saved = vscode.workspace.onDidSaveTextDocument(() => this.refreshSoon());
    const changed = store.onDidChange(() => this.refreshSoon());
    const recolored = [vscode.window.onDidChangeActiveColorTheme(() => this.sendColors()),
      vscode.workspace.onDidChangeConfiguration((event) => { if (event.affectsConfiguration('workbench')) this.sendColors(); })];
    panel.onDidChangeViewState(() => { if (panel.visible && this.missedChange) this.refreshSoon(); });
    panel.webview.onDidReceiveMessage((message) => this.receive(message));
    panel.onDidDispose(() => {
      saved.dispose();
      changed.dispose();
      for (const listener of recolored) listener.dispose();
      clearTimeout(this.timer);
      this.searching?.abort();
      GraphPanel.current = undefined;
    });
  }

  async sendColors() {
    this.post('colors', { colors: await codeColors(vscode) });
  }

  go(target) {
    return this.post('show', target);
  }

  post(type, data) {
    return this.panel.webview.postMessage({ type, ...data });
  }

  async receive(message) {
    let result;
    try {
      result = await this.handle(message);
    } catch (error) {
      this.post('error', { ...explain(error, message), request: message.type });
    }
    if (SHOWS_PROGRESS.has(message.type)) this.post('done', { request: message.type, name: message.name, message: message.type === 'action' ? result : undefined });
  }

  async handle(message) {
    if (message.type === 'load') return this.load(message);
    if (message.type === 'chooseRepos') return this.store.choose();
    if (message.type === 'filesAs') return void this.store.context.globalState.update('filesAs', message.mode === 'tree' ? 'tree' : 'list');
    if (message.type === 'look') return void this.store.context.globalState.update('look', message.mode === 'timeline' ? 'timeline' : 'compact');
    if (message.type === 'hoverScrolls') return void this.store.context.globalState.update('hoverScrolls', message.isOn === true);
    if (message.type === 'tourSeen') return void this.store.context.globalState.update('tour', 'seen');
    if (message.type === 'openSidebar') {
      await vscode.commands.executeCommand('myCommitGraph.section.branches');
      return void await vscode.commands.executeCommand('myCommitGraph.sidebar.focus');
    }
    const { repo } = this.store;
    if (!repo) return;
    switch (message.type) {
      case 'details':
        return this.post('details', { details: await git.getDetails(repo, message.sha) });
      case 'compare':
        return this.post('details', { details: await git.compare(repo, message.base, message.sha) });
      case 'stats':
        return this.post('stats', { stats: await git.getStats(repo, message.shas) });
      case 'search':
        return this.search(repo, message);
      case 'openFile':
        return openDiff(repo, message);
      case 'openOnDisk':
        return openOnDisk(repo, message.path);
      case 'diff':
        return this.post('diff', { request: message.request, file: message.file, diff: await git.fileDiff(repo, message) });
      case 'copy':
        return vscode.env.clipboard.writeText(String(message.text));
      case 'action':
        try {
          return await runAction(repo, message.name, message);
        } finally {
          this.refreshSoon(); // the file watcher usually sees the same change, so this joins the two
        }
    }
  }

  async load(message) {
    const { repo: wanted, filter, limit, hideMerges, fresh, request, sha } = { ...message, ...this.target };
    this.target = null;
    if (fresh) this.sendColors();
    const { repo, shown } = await this.store.open(wanted ?? undefined);
    const safeLimit = Math.min(Math.max(Number(limit) || PAGE, 1), MAX_ROWS);
    const { context } = this.store;
    const loading = Promise.all([git.loadGraph(repo, { filter, limit: safeLimit, hideMerges }), unfinishedPick(repo), recentPicks(repo)]);
    loading.catch(() => {}); // it is awaited below
    const dataOf = (graph, pick, recent) => ({
      graph, pick, recent, isNewUser: context.globalState.get('tour') === 'waiting', repo, repoCount: this.store.all.length,
      filesAs: context.globalState.get('filesAs', 'list'),
      look: context.globalState.get('look', 'compact'),
      hoverScrolls: context.globalState.get('hoverScrolls', false),
      repos: shown.map((root) => ({ root, name: path.basename(root) })),
    });
    // A new page starts with the graph of last time, and the real one replaces it when Git has answered.
    const key = safeLimit === PAGE ? JSON.stringify([context.extension.packageJSON.version, repo, filter, Boolean(hideMerges)]) : null;
    const last = fresh && !sha && key ? await readLast(context, key) : null;
    if (last) {
      const old = dataOf(last.graph, null, last.recent);
      this.signature = JSON.stringify([old, safeLimit, hideMerges]);
      this.post('graph', { request, ...old });
    }
    const [graph, pick, recent] = await loading;
    const data = dataOf({ ...graph, hasMore: graph.hasMore && safeLimit < MAX_ROWS }, pick, recent);
    // Most refreshes change nothing on screen, for example a second save of the same file.
    const signature = JSON.stringify([data, safeLimit, hideMerges]);
    const isSame = (!fresh || Boolean(last)) && signature === this.signature;
    this.signature = signature;
    this.post(isSame ? 'same' : 'graph', isSame ? { request } : { request, select: sha, ...data });
    if (key && !isSame) keepLast(context, key, { graph: data.graph, recent }).catch((error) => console.error('My Commit Graph could not keep its last graph:', error));
  }

  /** Only the newest search matters, so stop the one before it. */
  async search(repo, { query, filter, hideMerges }) {
    this.searching?.abort();
    this.searching = new AbortController();
    const { signal } = this.searching;
    try {
      this.post('results', { query, shas: await git.search(repo, { query, filter, hideMerges, signal }) });
    } catch (error) {
      if (!signal.aborted) throw error;
    }
  }

  refreshSoon() {
    clearTimeout(this.timer);
    this.missedChange = !this.panel.visible; // a hidden page waits until it is shown again
    if (this.missedChange) return;
    this.timer = setTimeout(() => this.post('changed', {}), REFRESH_DELAY_MS);
  }
}

function openDiff(repo, { base, sha, file }) {
  const left = { path: file.oldPath, sha: file.status === 'A' ? null : base };
  const right = { path: file.path, sha: file.status === 'D' ? null : sha };
  const label = sha === git.WIP ? 'uncommitted' : git.short(sha);
  return openRevisions(repo, left, right, `${path.basename(file.path)} (${label})`);
}

/** Open the file as it is now, not as it was in the commit. */
async function openOnDisk(repo, filePath) {
  const uri = fileUri(repo, git.WIP, filePath);
  try {
    await vscode.workspace.fs.stat(uri);
  } catch {
    throw new Error(`${filePath} is not in your folder now. It was deleted, renamed, or is on another branch.`);
  }
  return vscode.commands.executeCommand('vscode.open', uri, { preview: false });
}

/** Each side is { path, sha }. A sha of WIP means the file on disk, and null means an empty side. */
function openRevisions(repo, left, right, title) {
  return vscode.commands.executeCommand('vscode.diff', fileUri(repo, left.sha, left.path), fileUri(repo, right.sha, right.path), title, { preview: canReuseTab() });
}

/** The editor replaces a preview tab (italic title). Let it replace our last diff, but never the user's own file. */
function canReuseTab() {
  const preview = vscode.window.tabGroups.activeTabGroup.tabs.find((tab) => tab.isPreview);
  return !preview || preview.input?.original?.scheme === FILE_SCHEME;
}

/** The address of a file at a commit, or on disk for WIP. No commit means an empty side in the diff. */
function fileUri(repo, sha, filePath) {
  if (sha === git.WIP) {
    const onDisk = path.resolve(repo, filePath);
    if (!onDisk.startsWith(repo + path.sep)) throw new Error('That file is outside the repository.');
    return vscode.Uri.file(onDisk);
  }
  // The same path as the file on disk, or the editor shows every change as a rename.
  return vscode.Uri.file(path.join(repo, filePath)).with({ scheme: FILE_SCHEME, query: JSON.stringify({ repo, sha, filePath }) });
}

const contentProvider = {
  provideTextDocumentContent(uri) {
    const { repo, sha, filePath } = JSON.parse(uri.query);
    return sha ? git.fileAt(repo, sha, filePath) : '';
  },
};

/** page: the name of a script in media/. */
function pageHtml(webview, media, page) {
  const uri = (file) => webview.asWebviewUri(vscode.Uri.joinPath(media, file));
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src ${webview.cspSource};">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="${uri('tokens.css')}">
<link rel="stylesheet" href="${uri('graph.css')}">
<title>My Commit Graph</title>
</head>
<body class="${page}-page">
<div id="app"></div>
<script type="module" src="${uri(`${page}.js`)}"></script>
</body>
</html>`;
}

module.exports = { GraphPanel, openDiff, openRevisions, openOnDisk, fileUri, pageHtml, contentProvider, VIEW_TYPE, FILE_SCHEME };
