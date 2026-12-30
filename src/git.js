'use strict';
const { execFile } = require('node:child_process');
const path = require('node:path');
const { layout } = require('./lanes');
const { findCopies } = require('./copies');
const { nameCommits } = require('./names');
const { markOwn, markWaiting, markAll } = require('./own');
const { parseDiff } = require('./diff');

const WIP = 'WIP';
const MAX_OUTPUT_BYTES = 256 * 1024 * 1024;
const MAX_SEARCH_RESULTS = 5000;
const MAIN_BRANCHES = new Set(['main', 'master', 'stage', 'staging', 'develop', 'development', 'dev', 'qa', 'production']);
const TRUNK_ORDER = ['main', 'master', 'production', 'stage', 'staging', 'development', 'develop', 'dev'];
const SHA = /^[0-9a-f]{40,64}$/;
const LOG_FORMAT = '%H%x1f%T%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%ct%x1f%s';

/**
 * On a Mac, /usr/bin/git is a launcher that looks up the real Git on every call, which takes far longer
 * than most commands. Look it up once. Any other Git on the PATH is used as it is.
 */
async function findGit() {
  if (process.platform !== 'darwin') return 'git';
  const ask = (file, args) => new Promise((resolve) => {
    execFile(file, args, (error, stdout) => resolve(error ? '' : stdout.trim()));
  });
  if ((await ask('/usr/bin/which', ['git'])) !== '/usr/bin/git') return 'git';
  return (await ask('/usr/bin/xcrun', ['--find', 'git'])) || 'git';
}
let gitPath;

async function run(repo, args, { okCodes = [0], signal, input } = {}) {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_EDITOR: 'true', LANGUAGE: 'en' }; // errors.js reads the English messages
  const fullArgs = ['-c', 'color.ui=false', '-c', 'log.showSignature=false', ...args];
  gitPath ??= findGit();
  const file = await gitPath;
  return new Promise((resolve, reject) => {
    const child = execFile(file, fullArgs, { cwd: repo, env, maxBuffer: MAX_OUTPUT_BYTES, signal }, (error, stdout, stderr) => {
      if (!error || okCodes.includes(error.code)) return resolve(stdout);
      reject(Object.assign(new Error((stderr.trim() || stdout.trim() || error.message).trim()), { isGit: true }));
    });
    if (input === undefined) return;
    child.stdin.on('error', () => {}); // Git can stop before it reads everything. Its exit code tells why.
    child.stdin.end(input);
  });
}

const splitZ = (text) => text.split('\0').filter(Boolean);
const short = (sha) => sha.slice(0, 8);

function assertSha(sha) {
  if (!SHA.test(sha)) throw new Error('Invalid commit id.');
  return sha;
}

async function getHead(repo) {
  const [branch, sha] = await Promise.all([
    run(repo, ['symbolic-ref', '-q', '--short', 'HEAD'], { okCodes: [0, 1] }),
    run(repo, ['rev-parse', '-q', '--verify', 'HEAD'], { okCodes: [0, 1] }),
  ]);
  return { branch: branch.trim() || null, sha: sha.trim() || null };
}

async function getRefs(repo) {
  const format = '%(refname)%1f%(objectname)%1f%(*objectname)%1f%(upstream:track,nobracket)%1f%(symref)%1f%(HEAD)%1f%(upstream)';
  const out = await run(repo, ['for-each-ref', `--format=${format}`, 'refs/heads', 'refs/remotes', 'refs/tags']);
  const kinds = { heads: 'branch', remotes: 'remote', tags: 'tag' };
  return out.split('\n').filter(Boolean).map((line) => {
    const [full, object, peeled, track, symref, mark, upstream] = line.split('\x1f');
    const [, group, ...rest] = full.split('/');
    return { full, name: rest.join('/'), kind: kinds[group], sha: peeled || object, track, symref, current: mark === '*', upstream };
  }).filter((ref) => !ref.symref);
}

const hasRemote = async (repo) => Boolean((await run(repo, ['remote'])).trim());

/** How many commits of the current branch are on no remote. Only for a branch without a remote copy, because "track" counts the others. */
async function countUnpublished(repo, refs) {
  const ref = refs.find((r) => r.current);
  if (!ref || (ref.upstream && ref.track !== 'gone') || !(await hasRemote(repo))) return 0;
  return Number(await run(repo, ['rev-list', '--count', ref.full, '--not', '--remotes', '--']));
}

async function getStashes(repo) {
  const out = await run(repo, ['stash', 'list', '-z', '--format=%H%x1f%P%x1f%gd']);
  return splitZ(out).map((record) => {
    const [sha, parents, name] = record.split('\x1f');
    return { sha, parents: parents.split(' '), name };
  });
}

/** Files with conflicts, by the two letters of git status: what happened to them compared with the last commit. */
const CONFLICTS = { DD: 'D', AU: 'M', UD: 'M', UA: 'A', DU: 'A', AA: 'M', UU: 'M' };

async function getWorkingFiles(repo) {
  const parts = splitZ(await run(repo, ['status', '--porcelain=v1', '-z', '-uall']));
  const files = [];
  for (let i = 0; i < parts.length; i++) {
    const code = parts[i].slice(0, 2);
    const path = parts[i].slice(3);
    const renamed = /[RC]/.test(code);
    const oldPath = renamed ? parts[++i] : path;
    const status = CONFLICTS[code] ?? (code === '??' ? 'A' : renamed ? 'R' : code.trim()[0]);
    files.push({ path, oldPath, status, added: null, deleted: null, ...(CONFLICTS[code] && { isConflict: true }) });
  }
  return files;
}

/** The branch name without the remote's name in front. */
const nameOf = (ref) => (ref.kind === 'remote' ? ref.name.slice(ref.name.indexOf('/') + 1) : ref.name);

/**
 * fork: the commit a branch was created from, or null when there is none to show (a main branch, a tag).
 * ownStart: where the branch's own commits end. It is nearer when the branch followed a main branch, or the other way round.
 * isEmpty: the branch has no commits of its own, because its newest commit is also on a main branch.
 * Git does not store this. The branch's own log knows it for branches made on this computer.
 * Otherwise take the nearest commit shared with a main branch.
 */
async function findFork(repo, branch, refs) {
  const nothing = { fork: null, ownStart: null, isEmpty: false };
  if (!branch || branch.kind === 'tag' || MAIN_BRANCHES.has(nameOf(branch))) return nothing;
  // First parents only: merging stage into the branch, or the branch into stage, does not move the start.
  const chain = async (full) => (await run(repo, ['rev-list', '--first-parent', full, '--'])).split('\n').filter(Boolean);
  const own = new Map((await chain(branch.full)).map((sha, i) => [sha, i]));

  let created = null;
  if (branch.kind === 'branch') {
    const log = await run(repo, ['reflog', 'show', '--format=%H%x1f%gs', branch.full, '--']);
    const [sha, note = ''] = log.trim().split('\n').at(-1).split('\x1f');
    const copiedFromRemote = note.endsWith(`/${branch.name}`); // starts at the remote branch's tip, not at its start
    if (note.startsWith('branch: Created from') && !copiedFromRemote && own.get(sha) > 0) created = sha;
  }
  const mains = refs.filter((ref) => ref.kind !== 'tag' && MAIN_BRANCHES.has(nameOf(ref)));
  const shared = (await Promise.all(mains.map((ref) => chain(ref.full))))
    .map((shas) => shas.find((sha) => own.has(sha))).filter(Boolean);
  const nearest = (shas) => shas.sort((x, y) => own.get(x) - own.get(y))[0] ?? null;
  const ownStart = nearest([...shared, ...(created ? [created] : [])]);
  return { fork: created ?? nearest(shared.filter((sha) => own.get(sha) > 0)), ownStart, isEmpty: ownStart === branch.sha };
}

/** Commits that "git pull" merged in from the same branch on the remote. They belong to the branch too. */
async function pulledTips(repo, ref, fork) {
  const name = nameOf(ref);
  const out = await run(repo, ['log', '-z', '--first-parent', '--merges', '--format=%P%x1f%s', ref.full, `^${fork}`, '--']);
  return splitZ(out).map((record) => record.split('\x1f')).filter(([, subject]) =>
    subject.startsWith(`Merge branch '${name}' of `)
    || subject.match(/^Merge remote-tracking branch '[^/]+\/(.+?)'/)?.[1] === name)
    .flatMap(([parents]) => parents.split(' ').slice(1));
}

const starts = new Map();

/** The start of a branch only moves when the branch or a main branch does, so remember it. */
async function branchStart(repo, ref, refs) {
  const mains = refs.filter((r) => r.kind !== 'tag' && MAIN_BRANCHES.has(nameOf(r)));
  const key = JSON.stringify([repo, ref?.full, ref?.sha, mains.map((r) => r.sha)]);
  if (!starts.has(key)) starts.set(key, await findFork(repo, ref, refs));
  return starts.get(key);
}

/** Turn the branch filter into revision arguments. Unknown refs are rejected. */
async function revisions(repo, filter, refs, head, stashes) {
  const headArg = head.sha ? ['HEAD'] : [];
  if (filter === 'all') {
    return { revs: [...headArg, '--branches', '--remotes', '--tags', ...stashes.map((s) => s.sha)], fork: null };
  }
  const ref = refs.find((r) => (filter === 'current' ? r.current : r.full === filter));
  if (!ref && filter !== 'current') throw new Error('That branch no longer exists.');
  const revs = ref ? [ref.full] : headArg;
  const start = await branchStart(repo, ref, refs);
  const { fork } = start;
  if (!fork) return { revs, fork };
  start.pulled ??= await pulledTips(repo, ref, fork);
  // "fork^!" keeps the fork commit itself and leaves out everything before it.
  return { revs: ['--first-parent', ...revs, ...start.pulled, `${fork}^!`], fork };
}

function parseLog(out) {
  return splitZ(out).map((record) => {
    const [sha, tree, parents, author, email, written, time, ...subject] = record.split('\x1f');
    return {
      sha, tree, author, email, written: Number(written), time: Number(time), // time: when it was added to the branch
      parents: parents ? parents.split(' ') : [],
      subject: subject.join('\x1f'),
    };
  });
}

/** The newest commit of the main branch: "main" before "stage" and the rest, local or remote, whichever is newer. */
function findMain(commits, refs) {
  const rowOf = new Map(commits.map((commit, i) => [commit.sha, i]));
  for (const name of TRUNK_ORDER) {
    const rows = refs.filter((ref) => ref.kind !== 'tag' && nameOf(ref) === name && rowOf.has(ref.sha)).map((ref) => rowOf.get(ref.sha));
    if (!rows.length) continue;
    return commits[Math.min(...rows)].sha;
  }
  return undefined;
}

/** Work of a main branch keeps its name, also when a newer branch that holds it too is nearer. */
function rankOf(ref) {
  const isRemote = Number(ref.kind === 'remote');
  const name = nameOf(ref);
  const trunk = TRUNK_ORDER.indexOf(name);
  if (trunk >= 0) return trunk * 2 + isRemote;
  return (MAIN_BRANCHES.has(name) ? 100 : 200) + isRemote;
}

/** Which line gets the color: the branch you are on, or the one branch that is shown. */
function ownLine({ filter, head, refs, first, copies, start: { ownStart, isEmpty } }) {
  const shownOf = (sha) => copies.get(sha) ?? sha;
  const alone = refs.find((ref) => ref.full === filter && !ref.current);
  if (alone) return { from: shownOf(alone.sha) };
  return { from: shownOf(first ?? head.sha), until: isEmpty ? null : shownOf(ownStart), only: isEmpty ? shownOf(head.sha) : null };
}

/**
 * Commits on the remote copy of your branch that are not in it yet: { from, mine }, or null when there are none.
 * isNext: they simply follow your newest commit, so a pull only moves your branch forward.
 */
function findWaiting(commits, refs, head) {
  const current = refs.find((ref) => ref.current);
  const from = current?.upstream && refs.find((ref) => ref.full === current.upstream)?.sha;
  if (!from) return null;
  const mine = new Set([head.sha]);
  for (const { sha, parents } of commits) if (mine.has(sha)) parents.forEach((parent) => mine.add(parent)); // children come first
  if (mine.has(from)) return null;
  const bySha = new Map(commits.map((commit) => [commit.sha, commit]));
  let at = from;
  while (bySha.has(at) && !mine.has(at)) at = bySha.get(at).parents[0];
  return { from, mine, isNext: at === head.sha };
}

async function loadGraph(repo, { filter: wanted = 'all', limit = 1000, hideMerges = false } = {}) {
  const status = getWorkingFiles(repo); // the slowest one, and the history does not need it
  status.catch(() => {}); // it is awaited below, which another error can prevent
  const [head, refs, stashes] = await Promise.all([getHead(repo), getRefs(repo), getStashes(repo)]);
  // A saved filter can name a branch that is gone, or one from another repository.
  const filter = wanted === 'current' || refs.some((ref) => ref.full === wanted) ? wanted : 'all';
  const { revs, fork } = await revisions(repo, filter, refs, head, stashes);
  const [log, start, working, unpublished] = await Promise.all([
    revs.length ? run(repo, ['log', '-z', '--date-order', `--format=${LOG_FORMAT}`, '-n', String(limit + 1), ...revs, '--']) : '',
    branchStart(repo, refs.find((ref) => ref.current), refs),
    status,
    countUnpublished(repo, refs),
  ]);
  const raw = parseLog(log);

  // A stash also has hidden "index" and "untracked" parent commits. Leave those out.
  const stashBySha = new Map(stashes.map((s) => [s.sha, s]));
  const hidden = new Set(stashes.flatMap((s) => s.parents.slice(1)));
  const isShown = (c) => !hidden.has(c.sha) && !(fork && hideMerges && c.parents.length > 1 && c.sha !== fork);
  const bySha = new Map(raw.map((c) => [c.sha, c]));
  const nextShown = (sha) => {
    let commit = bySha.get(sha);
    while (commit && !isShown(commit)) commit = bySha.get(commit.parents[0]);
    return commit?.sha ?? sha;
  };
  const commits = raw.slice(0, limit).filter(isShown).map((commit) => {
    const c = { ...commit, isMerge: commit.parents.length > 1 && !stashBySha.has(commit.sha) }; // some parents are left out below
    if (fork) {
      // Lines skip hidden merges, and leave out branches that are not on screen.
      const parents = c.sha === fork ? [] : c.parents.filter((sha, i) => i === 0 || bySha.has(sha)).map(nextShown);
      return { ...c, parents: [...new Set(parents)], isFork: c.sha === fork };
    }
    const stash = stashBySha.get(c.sha);
    return stash ? { ...c, parents: c.parents.slice(0, 1), stash: stash.name } : c;
  });
  if (working.length && (filter === 'all' || filter === 'current')) {
    commits.unshift({
      sha: WIP, parents: head.sha ? [head.sha] : [], author: '', email: '', written: null, time: null,
      conflicts: working.filter((file) => file.isConflict).length,
      subject: `Uncommitted changes (${working.length} ${working.length === 1 ? 'file' : 'files'})`,
    });
  }
  // The branch you are on is the first line, with uncommitted work on top of it. The main branch comes next.
  const isLoaded = (sha) => commits.some((commit) => commit.sha === sha);
  const first = commits[0]?.sha === WIP ? WIP : isLoaded(head.sha) ? head.sha : null;
  const main = findMain(commits, refs);
  const named = new Set([head.sha, ...refs.map((ref) => ref.sha)]);
  const copies = fork ? new Map() : findCopies(commits, [first, main].filter(Boolean), named);
  const shown = commits.filter((commit) => !copies.has(commit.sha));
  const waiting = filter === 'all' ? findWaiting(shown, refs, head) : null;
  // They go straight above your newest commit, unless your uncommitted work is there.
  const isAbove = waiting?.isNext && first === head.sha;
  const lines = layout(shown, fork ? undefined : isAbove ? waiting.from : first ?? main);
  const names = nameCommits(commits, refs, rankOf);
  const rows = shown.map(({ tree, ...commit }, i) => ({ ...commit, ...lines[i], branch: names.get(commit.sha) ?? null }));
  const marked = fork ? markAll(rows) : markOwn(rows, ownLine({ filter, head, refs, first, copies, start }));
  return {
    head: { ...head, unpublished }, filter, fork, copies: Object.fromEntries(copies), copyNames: Object.fromEntries([...copies].flat().map((sha) => [sha, names.get(sha)?.name ?? ''])), hasMore: raw.length > limit,
    refs: refs.map((ref) => ({ ...ref, isMain: ref.kind !== 'tag' && MAIN_BRANCHES.has(nameOf(ref)) })),
    rows: waiting ? markWaiting(marked, waiting) : marked,
  };
}

function parseSearch(query) {
  const found = { author: '', file: '', change: '' };
  const text = query.replace(/\b(author|file|change):(?:"([^"]*)"|(\S+))/g, (_, key, quoted, word) => {
    found[key] = quoted ?? word;
    return ' ';
  }).trim().replace(/\s+/g, ' ');
  return { ...found, text };
}

async function search(repo, { filter = 'all', query, hideMerges = false, signal }) {
  const { author, file, change, text } = parseSearch(query);
  if (!author && !file && !change && !text) return [];
  const [head, refs, stashes] = await Promise.all([getHead(repo), getRefs(repo), getStashes(repo)]);
  const { revs, fork } = await revisions(repo, filter, refs, head, stashes);
  if (!revs.length) return [];
  const args = ['log', '--date-order', '--format=%H', '-i', '-F', '-n', String(MAX_SEARCH_RESULTS)];
  if (text) args.push(`--grep=${text}`);
  if (author) args.push(`--author=${author}`);
  if (change) args.push(`-S${change}`);
  if (fork && hideMerges) args.push('--no-merges');
  args.push(...revs, '--');
  if (file) args.push(`:(icase)*${file}*`);

  const isSha = /^[0-9a-f]{4,64}$/i.test(text);
  const [byText, bySha] = await Promise.all([
    run(repo, args, { signal }),
    isSha ? run(repo, ['rev-parse', '-q', '--verify', `${text}^{commit}`], { okCodes: [0, 1, 128] }) : '',
  ]);
  return [...new Set([...bySha.split('\n'), ...byText.split('\n')].filter(Boolean))];
}

const FILE_LIST = ['-M', '-z', '--raw', '--numstat'];

const diffFiles = async (repo, base, sha) => parseFiles(await run(repo, ['diff-tree', '-r', ...FILE_LIST, base, sha]));

function parseFiles(out) {
  // Git prints every file's status first (":mode mode id id M"), then every file's line counts ("3\t1\tpath").
  const parts = splitZ(out);
  const files = new Map();
  for (let i = 0; i < parts.length; i++) {
    if (parts[i].startsWith(':')) {
      const status = parts[i].split(' ')[4][0];
      const oldPath = parts[++i];
      const path = status === 'R' || status === 'C' ? parts[++i] : oldPath;
      files.set(path, { path, oldPath, status });
      continue;
    }
    const [added, deleted, samePath] = parts[i].split('\t');
    if (!samePath) i += 2; // a rename lists the old and new path separately
    const toCount = (value) => (value === '-' ? null : Number(value)); // "-" means a binary file
    Object.assign(files.get(samePath || parts[i]), { added: toCount(added), deleted: toCount(deleted) });
  }
  return [...files.values()];
}

async function getDetails(repo, sha) {
  if (sha === WIP) {
    const { sha: base } = await getHead(repo);
    return { sha, base, files: await getWorkingFiles(repo) };
  }
  assertSha(sha);
  const out = await run(repo, ['show', '-s', '--format=%P%x1f%an%x1f%ae%x1f%at%x1f%cn%x1f%ct%x1f%B', sha]);
  const [parentText, author, email, time, committer, commitTime, ...body] = out.split('\x1f');
  const parents = parentText ? parentText.split(' ') : [];
  const base = parents[0] ?? (await run(repo, ['hash-object', '-t', 'tree', '/dev/null'])).trim();
  return {
    sha, base, parents, author, email, committer,
    time: Number(time), commitTime: Number(commitTime),
    message: body.join('\x1f').trim(), files: await diffFiles(repo, base, sha),
  };
}

async function compare(repo, base, sha) {
  return { compared: true, base: assertSha(base), sha: assertSha(sha), files: await diffFiles(repo, base, sha) };
}

/**
 * How the files on disk differ from a commit, in one folder ('' is the whole repository).
 * 'A' is only on disk, 'D' is only in the commit. Ignored files are left out.
 */
async function compareWithDisk(repo, commit, folder) {
  const paths = folder ? ['--', `:(top,literal)${folder}`] : ['--'];
  const [changed, untracked] = await Promise.all([
    run(repo, ['diff', '--no-ext-diff', '--no-relative', ...FILE_LIST, assertSha(commit), ...paths]).then(parseFiles),
    run(repo, ['ls-files', '--others', '--exclude-standard', '-z', ...paths]).then(splitZ),
  ]);
  // Git calls a file deleted when it is on disk but not tracked yet, so look at what is really in it.
  const onDisk = new Set(untracked);
  const both = changed.filter((file) => file.status === 'D' && onDisk.has(file.path));
  const isSame = await Promise.all(both.map((file) => isSameOnDisk(repo, commit, file.path)));
  const same = new Set(both.filter((_, i) => isSame[i]).map((file) => file.path));
  const known = new Set(changed.map((file) => file.path));
  const files = changed.filter((file) => !same.has(file.path))
    .map((file) => (file.status === 'D' && onDisk.has(file.path) ? { ...file, status: 'M', added: null, deleted: null } : file));
  const fresh = untracked.filter((name) => !known.has(name)).map((name) => ({ path: name, oldPath: name, status: 'A', added: null, deleted: null }));
  return [...files, ...fresh].sort((a, b) => a.path.localeCompare(b.path));
}

/** Both must exist. */
async function isSameOnDisk(repo, commit, file) {
  const [then, now] = await Promise.all([
    run(repo, ['rev-parse', `${assertSha(commit)}:${file}`]), run(repo, ['hash-object', '--', file]),
  ]);
  return then === now;
}

/** Added and deleted line totals for the rows on screen. Merge commits have none. */
async function getStats(repo, shas) {
  const wanted = shas.filter((sha) => SHA.test(sha));
  if (!wanted.length) return {};
  const out = await run(repo, ['log', '--no-walk=unsorted', '--shortstat', '--format=%x1e%H', ...wanted, '--']);
  const total = (block, word) => Number(block.match(new RegExp(`(\\d+) ${word}`))?.[1] ?? 0);
  return Object.fromEntries(out.split('\x1e').filter(Boolean).map((block) => [
    block.split('\n')[0],
    { files: total(block, 'files? changed'), added: total(block, 'insertion'), deleted: total(block, 'deletion') },
  ]));
}

/** The changed lines of one file between two commits, or between a commit and the files on disk (WIP). */
async function fileDiff(repo, { base, sha, file }) {
  const from = base ? assertSha(base) : (await run(repo, ['hash-object', '-t', 'tree', '/dev/null'])).trim();
  const options = ['--no-ext-diff', '--no-textconv', '--submodule=short', '-M'];
  const paths = [...new Set([file.oldPath, file.path])];
  // Literal, because names such as "[id].js" would otherwise be read as patterns.
  const out = await run(repo, ['--literal-pathspecs', 'diff', ...options, from, ...(sha === WIP ? [] : [assertSha(sha)]), '--', ...paths]);
  if (out || sha !== WIP || file.status !== 'A') return parseDiff(out);
  // Git leaves out files it does not track yet, so compare the file with nothing. Exit code 1 means "different".
  if (!path.resolve(repo, file.path).startsWith(repo + path.sep)) throw new Error('That file is outside the repository.');
  return parseDiff(await run(repo, ['diff', '--no-index', ...options, '--', '/dev/null', file.path], { okCodes: [0, 1] }));
}

function fileAt(repo, sha, path) {
  return run(repo, ['show', `${assertSha(sha)}:${path}`]);
}

module.exports = {
  MAIN_BRANCHES, WIP, run, hasRemote, short, assertSha, getHead, getRefs, getStashes, loadGraph, search, getDetails, compare, compareWithDisk, isSameOnDisk, getStats, fileDiff, fileAt,
};
