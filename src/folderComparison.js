'use strict';
const path = require('node:path');
const vscode = require('vscode');
const { folderDifferences, openDifference } = require('./compare');
const { inOneLine } = require('./errors');
const { pageHtml, openOnDisk } = require('./panel');

const VIEW_ID = 'myCommitGraph.folderComparison';
const FILES_AS = 'comparedFilesAs';

/** The list of files that differ between a folder and a branch, in our own tab. It is a page, because an editor list has one color for each row. */
class FolderComparisonView {
  constructor(store) {
    this.store = store;
    this.request = 0;
    store.context.subscriptions.push(
      vscode.window.registerWebviewViewProvider(VIEW_ID, this, { webviewOptions: { retainContextWhenHidden: true } }),
      store.onDidChange(() => this.refresh()),
      vscode.workspace.onDidSaveTextDocument(() => this.refresh()),
    );
  }

  resolveWebviewView(view) {
    this.view = view;
    const media = vscode.Uri.joinPath(this.store.context.extensionUri, 'media');
    view.webview.options = { enableScripts: true, localResourceRoots: [media] };
    view.webview.onDidReceiveMessage((message) => this.receive(message).catch((error) => vscode.window.showErrorMessage(inOneLine(error))));
    view.onDidDispose(() => { this.view = null; });
    view.webview.html = pageHtml(view.webview, media, 'compare');
  }

  async receive(message) {
    if (message.type === 'ready') return this.refresh();
    if (message.type === 'filesAs') return this.store.context.globalState.update(FILES_AS, message.mode === 'list' ? 'list' : 'tree');
    const { repo, branch } = this.store.folderComparison ?? {};
    if (!repo) return undefined;
    if (message.type === 'openChanges') return openDifference(this.store, { repo, sha: message.sha, file: message.file, branch: branch.name });
    if (message.type === 'openFile') return openOnDisk(repo, message.path);
    if (message.type === 'copy') return vscode.env.clipboard.writeText(String(message.text));
    return undefined;
  }

  /** Read the differences again and show them. Only the newest answer counts. */
  async refresh() {
    const { folderComparison } = this.store;
    if (!this.view || !folderComparison) return;
    const request = ++this.request;
    const { repo, folder, branch } = folderComparison;
    const names = { folder: path.basename(folder || repo), branch: branch.name };
    const answer = await vscode.window.withProgress({ location: { viewId: VIEW_ID } }, () =>
      folderDifferences(folderComparison).catch((error) => ({ error: inOneLine(error), files: [] })));
    if (request !== this.request) return;
    this.view?.webview.postMessage({ ...names, ...answer, filesAs: this.store.context.globalState.get(FILES_AS, 'tree') });
  }
}

module.exports = { FolderComparisonView };
