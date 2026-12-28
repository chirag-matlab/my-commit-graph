'use strict';

/** What Git, GitHub, GitLab and Bitbucket write in a merge commit. */
const MERGE_MESSAGES = [
  /^Merge pull request #\d+ from [^/\s]+\/(\S+)/, /^Merge remote-tracking branch '[^/']+\/([^']+)'/, /^Merge branch '([^']+)'/, /^Merged in (\S+) \(pull request/,
];
const nameInMerge = (subject) => MERGE_MESSAGES.map((pattern) => subject.match(pattern)?.[1]).find(Boolean);
const MERGED = 1000;

/**
 * Name the branch each commit is on: the one whose first-parent line holds it. Returns a Map of sha to { name, mergedInto }.
 * "rank" says which branch wins, lowest first: main branches, local ones, remote ones. Then the nearest one wins.
 * A branch that was merged and deleted has only the name in the merge commit, and mergedInto says where it went.
 * Commits must be ordered children first.
 */
function nameCommits(commits, refs, rank) {
  const found = new Map();
  const offer = (sha, next) => {
    const best = found.get(sha);
    if (!best || next.rank < best.rank || (next.rank === best.rank && next.distance < best.distance)) found.set(sha, next);
  };
  for (const ref of refs) if (ref.kind !== 'tag') offer(ref.sha, { name: ref.name, rank: rank(ref), distance: 0 });
  const forks = new Set(commits.filter((commit) => commit.isFork).map((commit) => commit.sha)); // it belongs to a branch that is not shown
  for (const { sha, parents, subject, isMerge } of commits) {
    const own = found.get(sha);
    if (own && parents.length && !forks.has(parents[0])) offer(parents[0], { ...own, distance: own.distance + 1 });
    const merged = isMerge && parents.length === 2 && nameInMerge(subject);
    if (merged) offer(parents[1], { name: merged, mergedInto: own?.name, rank: MERGED, distance: 0 });
  }
  return new Map([...found].map(([sha, { name, mergedInto }]) => [sha, { name, mergedInto }]));
}

module.exports = { nameCommits };
