'use strict';

/** The same author, writing time, message and files: one piece of work, stored twice by a cherry-pick or a rebase. */
const workOf = (commit) => [commit.tree, commit.written, commit.email, commit.subject].join('\x1f');

/** The commits on the first-parent line below a commit. */
function lineOf(sha, bySha) {
  const line = new Set();
  for (let commit = bySha.get(sha); commit; commit = bySha.get(commit.parents[0])) line.add(commit.sha);
  return line;
}

/**
 * Find branches that hold only copies of work shown elsewhere, so that they can share its line.
 * Returns a Map from each copy to the commit that stands for it. A branch with even one commit
 * of its own keeps its own line. Commits must be ordered children first.
 *   lines: the newest commit of the lines to keep, most important first
 *   named: commits that carry a branch or tag
 */
function findCopies(commits, lines, named) {
  const bySha = new Map(commits.map((commit) => [commit.sha, commit]));
  const important = lines.map((sha) => lineOf(sha, bySha));
  const rank = (commit) => { const at = important.findIndex((line) => line.has(commit.sha)); return at < 0 ? important.length : at; };
  const kept = new Map();
  for (const commit of commits) {
    if (!commit.tree || commit.stash) continue;
    const other = kept.get(workOf(commit));
    if (!other || rank(commit) <= rank(other)) kept.set(workOf(commit), commit); // of equals, the oldest row
  }
  const children = new Map();
  for (const commit of commits) for (const parent of commit.parents) children.set(parent, [...(children.get(parent) ?? []), commit.sha]);

  const blocked = new Set();
  for (;;) {
    const copies = new Map();
    for (const commit of commits) {
      const original = commit.tree && !commit.stash && kept.get(workOf(commit));
      const isFree = (children.get(commit.sha) ?? []).every((child) => copies.has(child));
      if (original && original !== commit && isFree && !blocked.has(commit.sha)) copies.set(commit.sha, original.sha);
    }
    // A commit left with neither a name nor a line above it belongs to a branch with work of its own.
    const cutOff = commits.filter(({ sha }) => !copies.has(sha) && !named.has(sha) && children.get(sha)?.every((child) => copies.has(child)));
    if (!cutOff.length) return copies;
    for (const { sha } of cutOff) children.get(sha).forEach((child) => blocked.add(child));
  }
}

/**
 * Name the branch each copy is on. Everything above a copy is a copy too, so only branches that end in one matter.
 * A local name wins over a remote one, and then the branch whose newest commit is nearest.
 */
function nameCopies(copies, commits, refs) {
  const bySha = new Map(commits.map((commit) => [commit.sha, commit]));
  const found = new Map();
  for (const ref of refs) {
    if (ref.kind === 'tag') continue;
    const isRemote = ref.kind === 'remote' ? 1 : 0;
    let distance = 0;
    for (let { sha } = ref; copies.has(sha); [sha] = bySha.get(sha).parents) {
      const best = found.get(sha);
      if (!best || isRemote - best.isRemote < 0 || (isRemote === best.isRemote && distance < best.distance)) found.set(sha, { name: ref.name, isRemote, distance });
      distance++;
    }
  }
  return new Map([...found].map(([sha, { name }]) => [sha, name]));
}

module.exports = { findCopies, nameCopies };
