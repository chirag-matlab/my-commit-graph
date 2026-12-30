'use strict';
const git = require('./git');

const FORMAT = '%(refname)%1f%(objectname)%1f%(upstream)%1f%(upstream:track,nobracket)%1f%(committerdate:unix)%1f%(committerdate:relative)%1f%(symref)%1f%(HEAD)';

/** All local and remote branches. */
async function getBranches(repo) {
  const [out, hasRemote] = await Promise.all([git.run(repo, ['for-each-ref', `--format=${FORMAT}`, 'refs/heads', 'refs/remotes']), git.hasRemote(repo)]);
  const refs = out.split('\n').filter(Boolean).map((line) => {
    const [full, sha, upstream, track, time, age, symref, mark] = line.split('\x1f');
    const isLocal = full.startsWith('refs/heads/');
    const count = (word) => Number(track.match(new RegExp(`${word} (\\d+)`))?.[1] ?? 0);
    return {
      full, sha, isLocal, symref, age, noRemote: !hasRemote, time: Number(time), current: mark === '*',
      name: full.split('/').slice(2).join('/'),
      upstream: upstream.replace('refs/remotes/', ''), gone: track === 'gone', ahead: count('ahead'), behind: count('behind'),
    };
  }).filter((ref) => !ref.symref);
  return { local: refs.filter((ref) => ref.isLocal), remote: refs.filter((ref) => !ref.isLocal) };
}

/**
 * Put branches that share a first word ("fix/...") in a folder. Newest work comes first,
 * after the current branch and the main branches.
 */
function groupBranches(branches, prefix = '') {
  const newest = [...branches].sort((a, b) => b.time - a.time).map((branch) => ({ branch, label: branch.name.slice(prefix.length) }));
  const folders = new Map();
  for (const entry of newest) {
    const [first, ...rest] = entry.label.split('/');
    if (rest.length) folders.set(first, [...(folders.get(first) ?? []), { branch: entry.branch, label: rest.join('/') }]);
  }
  const isPinned = ({ branch, label }) => branch?.current || git.MAIN_BRANCHES.has(label);
  const placed = new Set();
  const nodes = newest.flatMap((entry) => {
    const folder = entry.label.includes('/') ? entry.label.split('/')[0] : null;
    const children = folder && folders.get(folder);
    if (!children || children.length < 2 || entry.branch.current) return [entry];
    if (placed.has(folder)) return [];
    placed.add(folder);
    return [{ label: folder, children: children.filter(({ branch }) => !branch.current) }];
  });
  const rank = (node) => (node.branch?.current ? 0 : isPinned(node) ? 1 : 2);
  return nodes.sort((a, b) => rank(a) - rank(b));
}

/** What a branch waits for. Pull comes before push, because Git refuses a push while there are commits to pull. */
function waitsFor(branch) {
  if (!branch.isLocal) return null;
  if (branch.gone) return 'gone';
  if (branch.behind) return 'pull';
  return branch.ahead || (!branch.upstream && !branch.noRemote) ? 'push' : null;
}

/** The short text beside a branch. */
function describe(branch) {
  const sync = [branch.behind && `↓${branch.behind}`, branch.ahead && `↑${branch.ahead}`].filter(Boolean).join(' ');
  const state = !branch.isLocal ? '' : branch.gone ? 'deleted on remote' : !branch.upstream ? (branch.noRemote ? '' : 'not pushed') : sync;
  return [state, branch.age].filter(Boolean).join(' · ');
}

module.exports = { getBranches, groupBranches, waitsFor, describe };
