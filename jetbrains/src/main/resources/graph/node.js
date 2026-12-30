/** The few parts of Node that src/ uses, for a page without Node. call(name, data) asks the IDE, see Bridge.kt. */
export function makePath(isWindows) {
  const sep = isWindows ? '\\' : '/';
  const slashes = isWindows ? /[\\/]+/ : /\/+/;
  /** The part that ".." cannot leave: "/", "C:\" or "\\server\share\". */
  const ROOT = isWindows ? /^(?:[\\/]{2}[^\\/]+[\\/]+[^\\/]+[\\/]*|[A-Za-z]:[\\/]*|[\\/]+)/ : /^\/+/;
  const rootOf = (file) => {
    const found = file.match(ROOT)?.[0];
    return found ? found.replace(/[\\/]+$/, '').replaceAll('/', sep) + sep : '';
  };
  const normalize = (file) => {
    const root = rootOf(file);
    const parts = [];
    for (const part of file.replace(ROOT, '').split(slashes)) {
      if (!part || part === '.') continue;
      if (part !== '..') parts.push(part);
      else if (parts.length && parts.at(-1) !== '..') parts.pop();
      else if (!root) parts.push(part);
    }
    return root + parts.join(sep) || '.';
  };
  const join = (...parts) => normalize(parts.filter(Boolean).join(sep));
  /** The first part must be a full path, because a page has no folder of its own. */
  const resolve = (...parts) => {
    const start = parts.findLastIndex((part) => rootOf(part));
    if (start < 0) throw new Error(`Not a full path: ${parts.join(', ')}`);
    return join(...parts.slice(start));
  };
  const basename = (file) => file.replace(isWindows ? /^[A-Za-z]:/ : '', '').split(slashes).filter(Boolean).at(-1) ?? '';
  const dirname = (file) => {
    const whole = normalize(file);
    const root = rootOf(whole);
    const end = whole.lastIndexOf(sep);
    return end < root.length ? root || '.' : whole.slice(0, end);
  };
  const relative = (from, to) => {
    if (rootOf(resolve(from)) !== rootOf(resolve(to))) return resolve(to); // another drive
    const [a, b] = [resolve(from), resolve(to)].map((file) => file.split(sep).filter(Boolean));
    let same = 0;
    while (same < a.length && same < b.length && a[same] === b[same]) same++;
    return [...a.slice(same).map(() => '..'), ...b.slice(same)].join(sep);
  };
  return { sep, join, resolve, basename, dirname, relative };
}

export function makeNode(call, { isWindows, tmp }) {
  const file = (name) => async (path, ...rest) => call('file', { name, path, rest: rest.filter((value) => typeof value === 'string') });
  const kind = ({ type, name }) => ({ name, isDirectory: () => type === 'folder' });
  const fs = {
    ...Object.fromEntries(['access', 'mkdir', 'mkdtemp', 'readFile', 'realpath', 'rename', 'rm', 'writeFile'].map((name) => [name, file(name)])),
    stat: async (path) => kind(await file('stat')(path)),
    readdir: async (path) => (await file('readdir')(path)).map(kind),
  };

  /** Only Git can be started. The IDE knows where it is. */
  function execFile(program, args, { cwd, env = {}, signal }, done) {
    let input;
    const start = async () => {
      if (program !== 'git') throw new Error(`${program} cannot be started here.`);
      const { code, out, err } = await call('git', { cwd, args, env, input }, signal);
      if (code) throw Object.assign(new Error(`Git stopped with code ${code}.`), { code, out, err });
      return [out, err];
    };
    queueMicrotask(() => start().then(([out, err]) => done(null, out, err), (error) => done(error, error.out ?? '', error.err ?? ''))); // the input is given first
    return { stdin: { on() {}, end(text) { input = text; } } };
  }

  return {
    'node:path': makePath(isWindows),
    'node:fs/promises': fs,
    'node:os': { tmpdir: () => tmp },
    'node:child_process': { execFile },
  };
}
