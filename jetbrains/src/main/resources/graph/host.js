/** Runs the Git code of the extension (src/) in a page that is never shown. The IDE does what a page cannot. */
import { makeNode } from './node.js';
import { makeVscode } from './vscode.js';

const REQUIRE = /require\('(\.\/[^']+)'\)/g;

/** Load files of src/ and all they need. Returns a require() that runs them the way Node does. modules: what is not a file. */
async function load(names, modules, read) {
  const files = new Map();
  const fetchAll = async (file) => {
    if (files.has(file)) return;
    files.set(file, null);
    const text = await read(file);
    files.set(file, text);
    await Promise.all([...text.matchAll(REQUIRE)].map(([, next]) => fetchAll(next)));
  };
  await Promise.all(names.map(fetchAll));
  const ready = new Map();
  const require = (wanted) => {
    if (Object.hasOwn(modules, wanted)) return modules[wanted];
    if (ready.has(wanted)) return ready.get(wanted).exports;
    if (!files.has(wanted)) throw new Error(`${wanted} was not loaded.`);
    const module = { exports: {} };
    ready.set(wanted, module);
    new Function('module', 'exports', 'require', 'process', `${files.get(wanted)}\n//# sourceURL=src/${wanted.slice(2)}.js`)(module, module.exports, require, { platform: 'ide', env: {} });
    return module.exports;
  };
  return require;
}

/** Values the IDE remembers, for example the last repository. */
const memory = (call, place, values) => ({
  get: (key, other) => values[key] ?? other,
  update: async (key, value) => { values[key] = value; await call('remember', { place, values }); },
});

/** call(name, data, signal): ask the IDE. read(file): the text of a file in src/. Returns hear(event), for news from the IDE. */
export async function run(call, read) {
  const start = await call('start');
  let require;
  let store;
  const context = {
    subscriptions: [],
    extension: { packageJSON: { version: start.version } },
    globalState: memory(call, 'everywhere', start.everywhere),
    workspaceState: memory(call, 'here', start.here),
  };
  const { vscode, hear } = makeVscode(call, start, {
    commands: { 'myCommitGraph.open': () => require('./panel').GraphPanel.show(context, store) },
    textOf: (uri) => require('./panel').contentProvider.provideTextDocumentContent(uri),
  });
  context.extensionUri = vscode.Uri.file('');
  context.storageUri = vscode.Uri.file(start.storage);
  const modules = { ...makeNode(call, start), vscode };
  require = await load(['./store', './panel'], modules, read);
  if (!context.globalState.get('version')) await context.globalState.update('tour', 'waiting'); // someone new gets the tour
  await context.globalState.update('version', start.version);
  store = new (require('./store').RepoStore)(context);
  require('./panel').GraphPanel.show(context, store);
  return hear;
}
