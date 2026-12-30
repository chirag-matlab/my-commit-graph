/** The few parts of VS Code that the graph uses, made from the dialogs and editors of a JetBrains IDE. */
const page = `<head><link rel="stylesheet" href="/theme.css" id="theme"><script src="/page.js"></script>`;

class EventEmitter {
  listeners = new Set();
  event = (listener) => { this.listeners.add(listener); return { dispose: () => this.listeners.delete(listener) }; };
  fire(value) { for (const listener of [...this.listeners]) listener(value); }
  dispose() { this.listeners.clear(); }
}

class Uri {
  constructor(parts) { Object.assign(this, { scheme: 'file', query: '' }, parts); }
  get fsPath() { return this.path; }
  with(change) { return new Uri({ ...this, ...change }); }
  toString() { return this.path; }
  static file = (path) => new Uri({ path });
  static joinPath = (uri, ...parts) => new Uri({ ...uri, path: [uri.path, ...parts].join('/') });
}

/**
 * call(name, data): ask the IDE. start: { folders, isDark, isShown }. commands: what our own commands do.
 * textOf(uri): the text of a file at a commit. Returns the "vscode" module, and hear(event) for news from the IDE.
 */
export function makeVscode(call, start, { commands, textOf }) {
  const [messages, viewed, closed, saved, recolored, folders] = Array.from({ length: 6 }, () => new EventEmitter());
  const watchers = new Map();
  let nextWatcher = 0;

  const panel = {
    visible: start.isShown,
    reveal: () => call('reveal'),
    onDidChangeViewState: viewed.event,
    onDidDispose: closed.event,
    webview: {
      cspSource: "'self'",
      asWebviewUri: String,
      onDidReceiveMessage: messages.event,
      postMessage: (message) => call('post', message),
      set html(text) {
        call('html', { text: text.replace("default-src 'none';", "default-src 'none'; connect-src 'self';").replace('<head>', () => page)
          .replace('<body class="', `$&vscode-${start.isDark ? 'dark' : 'light'} no-sidebar `) });
      },
    },
  };

  /** Two forms: (text, ...buttons) and (text, options, ...buttons). */
  const message = (kind) => async (text, ...rest) => {
    const options = typeof rest[0] === 'object' ? rest.shift() : {};
    return (await call('message', { kind, text, detail: options.detail ?? '', isModal: Boolean(options.modal), buttons: rest })) ?? undefined;
  };

  async function showQuickPick(items, { title = '', placeHolder = '', canPickMany = false } = {}) {
    const rows = items.map((item) => (typeof item === 'string' ? { label: item } : item));
    const chosen = await call('choose', { title: title || placeHolder, hint: title ? placeHolder : '', isMany: canPickMany, rows: rows.map(({ label, description = '', picked = false }) => ({ label, description, picked })) });
    if (!chosen) return undefined;
    return canPickMany ? chosen.map((i) => items[i]) : items[chosen[0]];
  }

  const side = async (uri) => (uri.scheme === 'file' ? { path: uri.path, isOnDisk: true } : { path: uri.path, text: await textOf(uri) });
  const all = {
    'vscode.open': (uri) => call('open', { path: uri.path }),
    'vscode.openFolder': (uri) => call('openFolder', { path: uri.path }),
    'vscode.diff': async (left, right, title) => {
      const [before, after] = await Promise.all([side(left), side(right)]);
      return call('diff', { title, before, after });
    },
    'workbench.view.scm': () => call('commitWindow'),
    ...commands,
  };

  const vscode = {
    EventEmitter, Uri,
    ViewColumn: { Active: -1 }, ProgressLocation: { Window: 10 },
    RelativePattern: class { constructor(base, pattern) { Object.assign(this, { base, pattern }); } },
    commands: {
      executeCommand: async (name, ...args) => {
        if (!Object.hasOwn(all, name)) throw new Error(`"${name}" is not available in this IDE.`);
        return all[name](...args);
      },
    },
    env: { clipboard: { writeText: (text) => call('copy', { text }) } },
    extensions: { all: [], getExtension: () => undefined }, // so the code colors of tokens.css are used
    window: {
      activeColorTheme: { kind: start.isDark ? 2 : 1 },
      onDidChangeActiveColorTheme: recolored.event,
      tabGroups: { activeTabGroup: { tabs: [] } },
      createWebviewPanel: () => panel,
      showInformationMessage: message('info'), showWarningMessage: message('warning'), showErrorMessage: message('error'),
      showInputBox: async ({ prompt }) => (await call('input', { prompt })) ?? undefined,
      showQuickPick,
      withProgress: ({ title }, work) => work({ report() {} }, title),
    },
    workspace: {
      workspaceFolders: start.folders.map((path) => ({ uri: Uri.file(path) })),
      onDidChangeWorkspaceFolders: folders.event,
      onDidChangeConfiguration: () => ({ dispose() {} }),
      onDidSaveTextDocument: saved.event,
      getConfiguration: () => ({ get: () => undefined }),
      fs: { stat: ({ path }) => call('file', { name: 'stat', path, rest: [] }) },
      createFileSystemWatcher({ base }) {
        const id = nextWatcher++;
        const changes = new EventEmitter();
        watchers.set(id, changes);
        call('watch', { id, path: base.path });
        const none = () => ({ dispose() {} }); // every kind of change arrives as onDidChange
        return { onDidChange: changes.event, onDidCreate: none, onDidDelete: none, dispose() { watchers.delete(id); call('unwatch', { id }); } };
      },
    },
  };

  function hear({ type, ...event }) {
    if (type === 'message') messages.fire(event.message);
    else if (type === 'watched') watchers.get(event.id)?.fire({ path: event.path });
    else if (type === 'saved') saved.fire();
    else if (type === 'closed') closed.fire();
    else if (type === 'shown') { panel.visible = event.isShown; viewed.fire(); }
    else if (type === 'colors') { vscode.window.activeColorTheme = { kind: event.isDark ? 2 : 1 }; recolored.fire(); }
  }
  return { vscode, hear };
}
