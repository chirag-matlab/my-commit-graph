/**
 * What an action did to the graph, found by comparing the rows and branches of before and after.
 * It returns only names of things. replay.js shows it as movement.
 */

/** A commit keeps these when it is copied, or when it gets a new ID because an older one was deleted. */
const workOf = ({ written, email, subject }) => JSON.stringify([written, email, subject]);
const PICKS = new Set(['pickOnto', 'cherryPick', 'finishPick']);
const REVERTS = new Set(['revert', 'deleteCommit']); // the question about deleting can also end in a revert
const TAKES_OUT = new Set(['deleteCommit', 'reset']);

/** The rows that the other list does not have. The end of the list is left out: a page of commits just ends earlier or later there. */
function onlyIn(rows, others) {
  const last = rows.findLastIndex(({ sha }) => others.has(sha));
  return rows.slice(0, last + 1).filter(({ sha }) => sha !== 'WIP' && !others.has(sha));
}

/**
 * before, after: { rows, refs }. action: { name, sha, shas }.
 *   oldSha: Map from a commit to the one it was before, for commits that got a new ID
 *   added, removed: ids of commits, newest first
 *   pulled: ids of commits that waited on the remote, and are in your branch now
 *   labels: full names of the branches that point to another commit
 *   trip: { from, to: [ids], text, count }, a commit that visibly goes somewhere. to can be 'WIP'
 */
export function changesOf(before, after, { name, sha, shas = [sha] } = {}) {
  const [was, is] = [before, after].map(({ rows }) => new Map(rows.map((row) => [row.sha, row])));
  const gone = onlyIn(before.rows, is);
  const fresh = onlyIn(after.rows, was);
  const byWork = new Map(gone.map((row) => [workOf(row), row.sha]));
  const oldSha = new Map();
  for (const row of fresh) {
    const old = byWork.get(workOf(row));
    if (old && byWork.delete(workOf(row))) oldSha.set(row.sha, old);
  }
  const kept = new Set(oldSha.values());
  const removed = gone.filter((row) => !kept.has(row.sha));
  const added = fresh.filter((row) => !oldSha.has(row.sha));
  const oldRefs = new Map(before.refs.map((ref) => [ref.full, ref.sha]));
  const labels = after.refs.filter((ref) => oldRefs.has(ref.full) && oldRefs.get(ref.full) !== ref.sha && oldRefs.get(ref.full) !== oldSha.get(ref.sha)).map((ref) => ref.full);
  const idsOf = (rows) => rows.map((row) => row.sha);

  function findTrip() {
    const sources = before.rows.filter((row) => shas.includes(row.sha));
    if (PICKS.has(name) && sources.length) {
      const works = new Set(sources.map(workOf));
      const copies = added.filter((row) => works.has(workOf(row)));
      if (copies.length) return { from: sources[0].sha, to: idsOf(copies), text: copies[0].subject, count: copies.length };
    }
    const undoing = REVERTS.has(name) && sources.length && added.find(({ subject }) => /^(?:Revert|Reapply) "/.test(subject));
    if (undoing) return { from: sources[0].sha, to: [undoing.sha], text: undoing.subject, count: 1 };
    // shortcut: when a commit only changed files that were changed already, the number of files says nothing. The commit then just fades.
    const hasMoreWork = is.has('WIP') && is.get('WIP').subject !== was.get('WIP')?.subject;
    const leftOnRemote = after.rows.filter((row) => row.own === 'waits' && was.get(row.sha)?.own === true); // it was pushed, so it is still in the graph
    const taken = [...removed, ...leftOnRemote];
    if (TAKES_OUT.has(name) && taken.length && hasMoreWork) return { from: taken[0].sha, to: ['WIP'], text: taken[0].subject, count: taken.length };
    return null;
  }
  return {
    oldSha, added: idsOf(added), removed: idsOf(removed), labels, trip: findTrip(),
    pulled: idsOf(after.rows.filter((row) => row.own === true && was.get(row.sha)?.own === 'waits')),
  };
}

/** Where every branch points to. Two graphs with the same answer have the same branches. */
export const branchesOf = (refs) => refs.map((ref) => `${ref.full} ${ref.sha}`).join('\n');
