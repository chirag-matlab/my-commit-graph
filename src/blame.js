'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const vscode = require('vscode');
const git = require('./git');
const { blameLine, explainLine } = require('./line');

const DELAY_MS = 150; // wait until the cursor rests
const MAX_SUMMARY = 60;
const SETTING = 'lineBlame';
const LINKS = ['myCommitGraph.showCommitOf', 'myCommitGraph.openLineChange', 'myCommitGraph.copy'];
const UNITS = [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]];
const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

function ago(seconds) {
  const age = Date.now() / 1000 - seconds;
  const unit = UNITS.find(([, size]) => age >= size);
  return unit ? relative.format(-Math.floor(age / unit[1]), unit[0]) : 'just now';
}

const link = (label, command, argument) => `[${label}](command:myCommitGraph.${command}?${encodeURIComponent(JSON.stringify([argument]))})`;

/** The grey text after the line with the cursor, and the box shown when the mouse rests on it. */
class LineBlame {
  constructor() {
    this.style = vscode.window.createTextEditorDecorationType({
      after: { margin: '0 0 0 3em', color: new vscode.ThemeColor('editorCodeLens.foreground') },
      rangeBehavior: vscode.DecorationRangeBehavior.ClosedOpen,
    });
    this.roots = new Map(); // folder: its repository, or null
    this.shown = null;
    this.parts = [
      this.style,
      vscode.window.onDidChangeActiveTextEditor(() => this.soon()),
      vscode.window.onDidChangeTextEditorSelection(({ textEditor }) => {
        const isSameLine = this.shown?.editor === textEditor && this.shown.line === textEditor.selection.active.line;
        if (textEditor === vscode.window.activeTextEditor && !isSameLine) this.soon();
      }),
      vscode.workspace.onDidChangeTextDocument(({ document }) => {
        if (document === vscode.window.activeTextEditor?.document) this.soon();
      }),
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration(`myCommitGraph.${SETTING}`)) this.soon();
      }),
      vscode.languages.registerHoverProvider({ scheme: 'file' }, { provideHover: (document, position) => this.hover(document, position) }),
    ];
    this.soon();
  }

  soon() {
    this.clear();
    clearTimeout(this.timer);
    this.reading?.abort();
    this.timer = setTimeout(() => this.update(), DELAY_MS);
  }

  clear() {
    this.shown?.editor.setDecorations(this.style, []);
    this.shown = null;
  }

  async findFile(document) {
    const file = await fs.realpath(document.uri.fsPath);
    const folder = path.dirname(file);
    if (!this.roots.get(folder)) {
      this.roots.set(folder, await git.run(folder, ['rev-parse', '--show-toplevel']).then((out) => out.trim(), () => null));
    }
    return { file, repo: this.roots.get(folder) };
  }

  async update() {
    const editor = vscode.window.activeTextEditor;
    const isOn = vscode.workspace.getConfiguration('myCommitGraph').get(SETTING);
    if (!isOn || editor?.document.uri.scheme !== 'file') return;
    const { document } = editor;
    const { line } = editor.selection.active;
    if (document.lineAt(line).isEmptyOrWhitespace) return;
    this.reading = new AbortController();
    const { signal } = this.reading;
    try {
      const { file, repo } = await this.findFile(document);
      if (!repo) return;
      const blame = await blameLine(repo, file, line + 1, { signal, contents: document.isDirty ? document.getText() : undefined });
      if (signal.aborted) return;
      const summary = blame.summary?.length > MAX_SUMMARY ? `${blame.summary.slice(0, MAX_SUMMARY)}…` : blame.summary;
      const text = blame.isUncommitted ? 'You, not committed yet' : `${blame.author}, ${ago(blame.time)} • ${summary}`;
      const { end } = document.lineAt(line).range;
      this.shown = { editor, line, repo, blame };
      editor.setDecorations(this.style, [{ range: new vscode.Range(end, end), renderOptions: { after: { contentText: text } } }]);
    } catch {
      // A new file, or one that Git ignores, has no history to show. A stopped read is replaced by the next one.
    }
  }

  async hover(document, position) {
    const { shown } = this;
    if (!shown || shown.blame.isUncommitted || shown.editor.document !== document || shown.line !== position.line) return;
    const { end } = document.lineAt(position.line).range;
    if (position.character < end.character) return; // the grey text sits at the end of the line
    const { repo, blame } = shown;
    const { message, change } = await explainLine(repo, blame);

    // Names and messages come from other people, so they are added as text and never as links.
    const box = new vscode.MarkdownString('', true);
    box.isTrusted = { enabledCommands: LINKS };
    box.appendMarkdown('$(account) **').appendText(blame.author).appendMarkdown(`** $(history) ${ago(blame.time)} _(${new Date(blame.time * 1000).toLocaleString()})_\n\n`);
    const [subject, ...rest] = message.split('\n');
    box.appendText(subject).appendMarkdown('\n\n');
    if (change.length) box.appendCodeblock(change.join('\n'), 'diff');
    const at = { repo, sha: blame.sha, path: blame.path };
    const versions = `${blame.previous ? git.short(blame.previous) : 'new file'} ↔ ${git.short(blame.sha)}`;
    box.appendMarkdown([
      link(`$(git-commit) ${git.short(blame.sha)}`, 'showCommitOf', at),
      link(`$(git-compare) Changes ${versions}`, 'openLineChange', at),
      link('$(copy) Copy ID', 'copy', { text: blame.sha }),
    ].join('&nbsp;&nbsp;|&nbsp;&nbsp;'));
    // A long message goes last, so it never pushes the change and the links out of sight.
    const body = rest.join('\n').trim();
    if (body) box.appendMarkdown('\n\n---\n\n').appendText(body);
    return new vscode.Hover(box, new vscode.Range(end, end));
  }

  dispose() {
    clearTimeout(this.timer);
    this.reading?.abort();
    this.parts.forEach((part) => part.dispose());
  }
}

function toggleLineBlame() {
  const settings = vscode.workspace.getConfiguration('myCommitGraph');
  return settings.update(SETTING, !settings.get(SETTING), vscode.ConfigurationTarget.Global);
}

module.exports = { LineBlame, toggleLineBlame };
