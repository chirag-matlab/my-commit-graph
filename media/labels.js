/** The labels a row shows: your branch, then main branches, then the rest. Names on hidden copies are in the tooltip instead. */
export function labelsOf(refs) {
  const rank = (ref) => (ref.current ? 0 : ref.isMain ? 1 : 2);
  return refs.filter((ref) => !ref.isCopy || ref.current || ref.isMain).sort((a, b) => rank(a) - rank(b));
}

/** The number in what Git says about a branch and its remote copy, such as "ahead 1, behind 9". */
export const countIn = (track, word) => Number(track?.match(new RegExp(`${word} (\\d+)`))?.[1] ?? 0);

/** For each shown commit, the other commits with the same work: Map of id to [{ sha, name }]. */
export function copiesByCommit(copies, names) {
  const found = new Map();
  for (const [sha, shown] of Object.entries(copies)) {
    if (!found.has(shown)) found.set(shown, []);
    found.get(shown).push({ sha, name: names[sha] ?? '' });
  }
  return found;
}
