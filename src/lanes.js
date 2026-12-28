'use strict';

/**
 * Give every commit a lane and the line pieces its row must draw.
 * Commits must be ordered children first.
 *   up:   [lane, color] lines from the top edge into the commit
 *   down: [lane, color] lines from the commit to the bottom edge
 *   pass: [lane, color] lines that only cross the row
 * trunk: the newest commit of the main branch. That branch then keeps the first lane, and the others
 * grow out of it. The lane stays empty (hidden) above that commit.
 */
function layout(commits, trunk) {
  let active = trunk ? [{ sha: trunk, color: 0, hidden: true }] : []; // active[lane] = { sha, color } the commit that lane is waiting for
  let nextColor = active.length;

  return commits.map(({ sha, parents }) => {
    const waiting = active.flatMap((slot, lane) => (slot?.sha === sha ? [lane] : []));
    const lane = waiting.length ? waiting[0] : firstFree(active);
    const color = waiting.length ? active[lane].color : nextColor++;
    const up = waiting.filter((l) => !active[l].hidden).map((l) => [l, active[l].color]);
    const pass = active.flatMap((slot, l) => (slot && slot.sha !== sha && !slot.hidden ? [[l, slot.color]] : []));

    const next = active.map((slot) => (slot?.sha === sha ? null : slot));
    const down = parents.map((parent, i) => {
      if (i === 0) {
        next[lane] = { sha: parent, color };
        return [lane, color];
      }
      const existing = next.findIndex((slot) => slot?.sha === parent);
      if (existing >= 0) {
        next[existing] = { ...next[existing], hidden: false }; // a line now leads there
        return [existing, next[existing].color];
      }
      const free = firstFree(next);
      next[free] = { sha: parent, color: nextColor++ };
      return [free, next[free].color];
    });

    while (next.length && !next[next.length - 1]) next.pop();
    active = next;
    return { lane, color, up, down, pass };
  });
}

function firstFree(slots) {
  const free = slots.findIndex((slot) => !slot);
  return free >= 0 ? free : slots.length;
}

module.exports = { layout };
