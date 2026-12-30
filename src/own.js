'use strict';

/**
 * Mark the commits of one branch, and the line pieces between them: each piece becomes [lane, color, isOwn].
 * Pieces are found by their lane, because another line can have the same color.
 *   from: the newest commit of the branch
 *   until: the commit the branch was created from. Its dot is not marked. Without it, the line goes all the way down.
 *   only: mark just this commit and what is above it, for a branch that has no commits of its own
 */
function markOwn(rows, { from, until, only }) {
  return markLine(rows, from, (sha) => sha === until, true, only);
}

/** Mark the commits of the remote branch that are not in yours yet, as 'waits'. mine: the commits that are in it. */
const markWaiting = (rows, { from, mine }) => markLine(rows, from, (sha) => mine.has(sha), 'waits');

/** Follow the first parents down from a commit, until isEnd says so, and give the dots and line pieces a mark. */
function markLine(rows, from, isEnd, value, only) {
  const rowOf = new Map(rows.map((row, i) => [row.sha, i]));
  const found = new Set();
  const lines = rows.map(() => ({ up: new Set(), down: new Set(), pass: new Set() }));
  for (let at = rowOf.get(from); at !== undefined && !isEnd(rows[at].sha);) {
    found.add(at);
    const { lane, parents, sha } = rows[at];
    if (sha === only || !parents.length) break;
    const next = rowOf.get(parents[0]);
    lines[at].down.add(lane);
    for (let i = at + 1; i < (next ?? rows.length); i++) lines[i].pass.add(lane);
    if (next !== undefined) lines[next].up.add(lane);
    at = next;
  }
  return rows.map((row, i) => {
    const mark = (part) => row[part].map(([lane, color, before = false]) => [lane, color, lines[i][part].has(lane) ? value : before]);
    return { ...row, own: found.has(i) ? value : row.own ?? false, up: mark('up'), down: mark('down'), pass: mark('pass') };
  });
}

/** Everything shown belongs to the branch, except the commit it was created from. */
function markAll(rows) {
  const mark = (pieces) => pieces.map(([lane, color]) => [lane, color, true]);
  return rows.map((row) => ({ ...row, own: !row.isFork, up: mark(row.up), down: mark(row.down), pass: mark(row.pass) }));
}

module.exports = { markOwn, markWaiting, markAll };
