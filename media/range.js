/**
 * The commits between two rows, both included. When one is built on the other, only the commits of that line count,
 * so work of other branches that is drawn in between stays out. Otherwise it is every commit in between.
 */
export function rangeBetween(rows, from, to) {
  const [first, last] = [Math.min(from, to), Math.max(from, to)];
  const between = rows.slice(first, last + 1).filter((row) => row.sha !== 'WIP' && !row.stash);
  const bySha = new Map(between.map((row) => [row.sha, row]));
  const line = [];
  for (let row = bySha.get(rows[first].sha); row; row = bySha.get(row.parents[0])) line.push(row);
  return line.at(-1)?.sha === rows[last].sha ? line : between;
}
