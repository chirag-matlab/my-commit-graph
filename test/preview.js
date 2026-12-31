'use strict';
/**
 * Show the real pages in a browser, with the data of a real repository. Git actions are never run.
 *   node test/preview.js <repository> [port]
 *   /?theme=dark|light|hc|hc-light          the graph
 *   /compare?theme=…                        the folder comparison
 * MEDIA=<folder> shows another version of the pages, to compare two versions.
 */
const fs = require('node:fs');
const http = require('node:http');
const Module = require('node:module');
const path = require('node:path');

const load = Module._load;
Module._load = (name, ...rest) => (name === 'vscode' ? { Uri: { joinPath: (...parts) => parts.join('/') } } : load(name, ...rest));
const git = require('../src/git');
const { pageHtml } = require('../src/panel');
const { recentPicks } = require('../src/pick');
const { unfinishedPick } = require('../src/unfinished');

const repo = fs.realpathSync(process.argv[2] ?? '.');
const port = Number(process.argv[3] ?? 4519);
const media = path.resolve(process.env.MEDIA ?? path.join(__dirname, '../media'));

const THEMES = {
  dark: ['vscode-dark', { 'editor-background': '#1f1f1f', foreground: '#cccccc', descriptionForeground: '#9d9d9d', 'panel-border': '#2b2b2b', focusBorder: '#0078d4',
    'list-inactiveSelectionBackground': '#37373d', 'list-activeSelectionBackground': '#04395e', 'list-activeSelectionForeground': '#ffffff', 'list-hoverBackground': '#2a2d2e',
    'button-background': '#0078d4', 'button-foreground': '#ffffff', 'menu-background': '#1f1f1f', 'menu-foreground': '#cccccc', 'menu-selectionBackground': '#0078d4', 'menu-selectionForeground': '#ffffff', 'menu-border': '#454545',
    'editorWidget-background': '#202020', 'editorHoverWidget-background': '#202020', 'editorHoverWidget-border': '#454545', 'input-background': '#313131', 'input-foreground': '#cccccc', 'input-placeholderForeground': '#989898', 'dropdown-background': '#313131', 'dropdown-foreground': '#cccccc',
    'badge-background': '#616161', 'badge-foreground': '#f8f8f8', 'textLink-foreground': '#4daafc', errorForeground: '#f85149',
    'gitDecoration-addedResourceForeground': '#81b88b', 'gitDecoration-deletedResourceForeground': '#c74e39', 'gitDecoration-modifiedResourceForeground': '#e2c08d',
    'diffEditor-insertedLineBackground': '#9bb95533', 'diffEditor-removedLineBackground': '#ff000033', 'charts-green': '#89d185', 'charts-orange': '#d18616' }],
  light: ['vscode-light', { 'editor-background': '#ffffff', foreground: '#3b3b3b', descriptionForeground: '#3b3b3b', 'panel-border': '#e5e5e5', focusBorder: '#005fb8',
    'list-inactiveSelectionBackground': '#e4e6f1', 'list-activeSelectionBackground': '#e8e8e8', 'list-activeSelectionForeground': '#000000', 'list-hoverBackground': '#f2f2f2',
    'button-background': '#005fb8', 'button-foreground': '#ffffff', 'menu-background': '#ffffff', 'menu-foreground': '#3b3b3b', 'menu-selectionBackground': '#005fb8', 'menu-selectionForeground': '#ffffff', 'menu-border': '#cecece',
    'editorWidget-background': '#f8f8f8', 'editorHoverWidget-background': '#f8f8f8', 'editorHoverWidget-border': '#c8c8c8', 'input-background': '#ffffff', 'input-foreground': '#3b3b3b', 'input-placeholderForeground': '#767676', 'dropdown-background': '#ffffff', 'dropdown-foreground': '#3b3b3b',
    'badge-background': '#cccccc', 'badge-foreground': '#3b3b3b', 'textLink-foreground': '#005fb8', errorForeground: '#f85149',
    'gitDecoration-addedResourceForeground': '#587c0c', 'gitDecoration-deletedResourceForeground': '#ad0707', 'gitDecoration-modifiedResourceForeground': '#895503',
    'diffEditor-insertedLineBackground': '#9bb95533', 'diffEditor-removedLineBackground': '#ff000033', 'charts-green': '#388a34', 'charts-orange': '#d18616' }],
  hc: ['vscode-high-contrast', { 'editor-background': '#000000', foreground: '#ffffff', descriptionForeground: '#ffffffb3', 'panel-border': '#6fc3df', focusBorder: '#f38518', contrastBorder: '#6fc3df', contrastActiveBorder: '#f38518',
    'menu-background': '#000000', 'menu-foreground': '#ffffff', 'menu-border': '#6fc3df', 'editorWidget-background': '#0c141f', 'editorHoverWidget-background': '#0c141f', 'editorHoverWidget-border': '#6fc3df',
    'input-background': '#000000', 'input-foreground': '#ffffff', 'dropdown-background': '#000000', 'dropdown-foreground': '#ffffff', 'badge-background': '#000000', 'badge-foreground': '#ffffff', 'button-background': '#000000', 'button-foreground': '#ffffff', 'textLink-foreground': '#21a6ff',
    'gitDecoration-addedResourceForeground': '#a1e3ad', 'gitDecoration-deletedResourceForeground': '#c74e39', 'gitDecoration-modifiedResourceForeground': '#e2c08d' }],
  'hc-light': ['vscode-high-contrast-light vscode-high-contrast', { 'editor-background': '#ffffff', foreground: '#292929', descriptionForeground: '#292929b3', 'panel-border': '#0f4a85', focusBorder: '#006bbd', contrastBorder: '#0f4a85', contrastActiveBorder: '#006bbd',
    'menu-background': '#ffffff', 'menu-foreground': '#292929', 'menu-border': '#0f4a85', 'editorWidget-background': '#ffffff', 'editorHoverWidget-background': '#ffffff', 'editorHoverWidget-border': '#0f4a85',
    'input-background': '#ffffff', 'input-foreground': '#292929', 'dropdown-background': '#ffffff', 'dropdown-foreground': '#292929', 'badge-background': '#0f4a85', 'badge-foreground': '#ffffff', 'button-background': '#0f4a85', 'button-foreground': '#ffffff', 'textLink-foreground': '#0f4a85',
    'gitDecoration-addedResourceForeground': '#374e06', 'gitDecoration-deletedResourceForeground': '#ad0707', 'gitDecoration-modifiedResourceForeground': '#895503' }],
};

const themeCss = (name) => `:root { color-scheme: ${name.includes('light') ? 'light' : 'dark'}; ${Object.entries({ ...THEMES[name][1], 'font-family': '-apple-system, sans-serif', 'font-size': '13px', 'editor-font-family': 'Menlo, monospace', 'editor-font-size': '12px' }).map(([key, value]) => `--vscode-${key}: ${value};`).join(' ')} }`;

// The page talks to this in place of VS Code. "sent" keeps what the page asked for.
const hostScript = `window.sent = []; let state;
window.acquireVsCodeApi = () => ({ getState: () => state, setState: (next) => { state = next; }, postMessage: async (message) => {
  sent.push(message);
  const answer = await fetch('/message' + location.pathname, { method: 'POST', body: JSON.stringify(message) });
  for (const data of await answer.json()) window.postMessage(data, '*');
} });`;

const remembered = { filesAs: 'list', look: 'compact', hoverScrolls: false };
async function answerGraph(message) {
  switch (message.type) {
    case 'load': {
      const graph = await git.loadGraph(repo, message);
      return [{ type: 'graph', request: message.request, repo, repoCount: 2, ...remembered, graph, pick: await unfinishedPick(repo), recent: await recentPicks(repo), isNewUser: Boolean(process.env.NEW_USER) && !remembered.tourSeen, repos: [{ root: repo, name: path.basename(repo) }, { root: '/tmp/other', name: 'other-project' }] }];
    }
    case 'filesAs': case 'look': remembered[message.type] = message.mode; return [];
    case 'tourSeen': remembered.tourSeen = true; return [];
    case 'hoverScrolls': remembered.hoverScrolls = message.isOn; return [];
    case 'details': return [{ type: 'details', details: await git.getDetails(repo, message.sha) }];
    case 'compare': return [{ type: 'details', details: await git.compare(repo, message.base, message.sha) }];
    case 'stats': return [{ type: 'stats', stats: await git.getStats(repo, message.shas) }];
    case 'search': return [{ type: 'results', query: message.query, shas: await git.search(repo, message) }];
    case 'diff': return [{ type: 'diff', request: message.request, file: message.file, diff: await git.fileDiff(repo, message) }, { type: 'done', request: 'diff', finished: true }];
    case 'copy': return [];
    default: return [{ type: 'done', request: message.type, name: message.name, finished: true }];
  }
}
async function answerCompare(message) {
  if (message.type === 'filesAs') remembered.filesAs = message.mode;
  if (message.type !== 'ready') return [];
  const { sha } = await git.getHead(repo);
  const [base] = (await git.run(repo, ['rev-list', '--max-parents=0', 'HEAD'])).split('\n');
  return [{ folder: 'src', branch: 'main', sha: base, files: (await git.compare(repo, base, sha)).files, filesAs: 'tree' }];
}

async function respond(request) {
  const url = new URL(request.url, 'http://localhost');
  const theme = Object.hasOwn(THEMES, url.searchParams.get('theme') ?? '') ? url.searchParams.get('theme') : 'dark';
  if (url.pathname === '/' || url.pathname === '/compare') {
    const page = url.pathname === '/' ? 'graph' : 'compare';
    const html = pageHtml({ asWebviewUri: String, cspSource: "'self'" }, '/media', page)
      .replace("default-src 'none';", "default-src 'none'; connect-src 'self';")
      .replace('<head>', `<head><link rel="stylesheet" href="/theme.css?theme=${theme}"><script src="/host.js"></script>`)
      .replace(`class="${page}-page"`, `class="${page}-page ${THEMES[theme][0]}${url.searchParams.has('still') ? ' vscode-reduce-motion' : ''}"`);
    return ['text/html', html];
  }
  if (url.pathname === '/theme.css') return ['text/css', themeCss(theme)];
  if (url.pathname === '/host.js') return ['text/javascript', hostScript];
  if (url.pathname.startsWith('/message')) {
    let body = '';
    for await (const part of request) body += part;
    const message = JSON.parse(body);
    const answer = url.pathname.endsWith('compare') ? answerCompare : answerGraph;
    const answers = await answer(message).catch((error) => [{ type: 'error', request: message.type, message: error.message }, { type: 'done', request: message.type }]);
    return ['application/json', JSON.stringify(answers)];
  }
  const file = path.join(media, path.basename(url.pathname));
  if (!fs.existsSync(file)) return [null, ''];
  return [{ '.css': 'text/css', '.js': 'text/javascript' }[path.extname(file)] ?? 'image/png', fs.readFileSync(file)];
}

http.createServer(async (request, response) => {
  const [type, body] = await respond(request).catch((error) => ['text/plain', error.stack]);
  response.writeHead(type ? 200 : 404, { 'content-type': type ?? 'text/plain', 'cache-control': 'no-store' });
  response.end(body);
}).listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${port}/`));
