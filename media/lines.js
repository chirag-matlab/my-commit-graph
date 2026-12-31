/**
 * Which line every piece of the graph belongs to. Lanes and colors change with each new commit, but a line is always
 * "the way from this commit to its first, second… parent". That name lets replay.js move a line instead of drawing another one.
 * Returns a Map of commit to { lane, pieces: [{ role: 'pass' | 'up' | 'down', lane, line }] }.
 */
export function linesOf(rows, idOf = (sha) => sha) {
  const active = []; // active[lane]: the line that is in that lane now
  return new Map(rows.map((row) => {
    const id = idOf(row.sha);
    const pieces = ['pass', 'up'].flatMap((role) => row[role].map(([lane]) => ({ role, lane, line: active[lane] })));
    for (const [lane] of row.up) delete active[lane];
    row.down.forEach(([lane], i) => {
      const line = `${id} ${i}`;
      active[lane] ??= line; // a line that joins another one ends there
      pieces.push({ role: 'down', lane, line });
    });
    return [id, { lane: row.lane, pieces }];
  }));
}

const UP_ENDS = -.1;      // Where a line begins or ends inside a row. A commit takes the whole row,
const COMMIT = .5;        // but a line that ends in a row leaves its lane free
const DOWN_BEGINS = .1;   // for one that begins below the dot.

/**
 * The graph as strands: a strand is what stays in one lane, from the row where it begins to the row where it ends.
 * placeOf(sha), placeOfLine(name): the { lane, color } it had before, if it was there.
 */
function strandsOf(rows, placeOf, placeOfLine) {
  const active = []; // active[lane]: the strand that is in that lane of the new order now
  const strands = [];
  const begin = (from) => { const strand = { from, to: rows.length, was: undefined }; strands.push(strand); return strand; };
  const placed = rows.map((row, i) => {
    const was = placeOf(row.sha);
    const pass = row.pass.map(([lane]) => active[lane]);
    const up = row.up.map(([lane]) => active[lane]);
    // Where lines meet, the one that was in the lane of this commit goes on.
    const goesOn = was ? up.filter((strand) => !strand.was || strand.was.lane === was.lane) : [];
    const own = goesOn.find((strand) => strand.isMine) ?? goesOn.find((strand) => strand.was) ?? goesOn[0]
      ?? up[row.up.findIndex(([lane]) => lane === row.lane)] ?? begin(i - COMMIT);
    own.was ??= was;
    if (row.own === true) own.isMine = true; // the branch you are on
    for (const [lane] of row.up) { if (active[lane] !== own) active[lane].to = i + UP_ENDS; active[lane] = undefined; }
    if (row.down.some(([lane]) => lane === row.lane)) active[row.lane] = own; else own.to = i + COMMIT;
    const down = row.down.map(([lane], n) => {
      active[lane] ??= begin(i + DOWN_BEGINS);
      active[lane].was ??= placeOfLine(row.sha, n);
      return active[lane];
    });
    return { own, pass, up, down };
  });
  return { strands, placed };
}

/**
 * The same rows, but every line that was there before stays in its lane and keeps its color. Without this, each new
 * commit would push the other lines aside. idOf(sha): the older ID of a commit that got a new one.
 */
export function keepLanes(before, rows, idOf = (sha) => sha) {
  if (!before.length) return rows;
  const old = new Map(before.map((row) => [row.sha, row]));
  const placeOfLine = (sha, n) => { const line = old.get(idOf(sha))?.down[n]; return line && { lane: line[0], color: line[1] }; };
  const { strands, placed } = strandsOf(rows, (sha) => old.get(idOf(sha)), placeOfLine);

  const taken = []; // taken[lane]: the strands in it
  const isFree = (lane, { from, to }) => !taken[lane]?.some((other) => from < other.to && other.from < to);
  const colors = new Set();
  let nextColor = 1 + before.reduce((most, { color, down }) => Math.max(most, color, ...down.map(([, number]) => number)), 0);
  const byRank = Map.groupBy(strands, ({ was, isMine }) => (was ? (isMine ? 0 : 1) : 2)); // your own branch never has to step aside
  for (const strand of [0, 1, 2].flatMap((rank) => byRank.get(rank) ?? [])) {
    let lane = strand.was?.lane ?? 0;
    if (!isFree(lane, strand)) for (lane = 0; !isFree(lane, strand);) lane++;
    (taken[lane] ??= []).push(strand);
    const color = strand.was && !colors.has(strand.was.color) ? strand.was.color : nextColor++;
    colors.add(color);
    Object.assign(strand, { lane, color });
  }
  return rows.map((row, i) => {
    const { own, up, down, pass } = placed[i];
    const put = (pieces, on) => pieces.map(([, , ...rest], n) => [on[n].lane, on[n].color, ...rest]);
    return { ...row, lane: own.lane, color: own.color, up: put(row.up, up), down: put(row.down, down), pass: put(row.pass, pass) };
  });
}
