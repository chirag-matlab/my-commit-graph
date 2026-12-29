/**
 * The options whose text has every typed word, in any order. groups: [{ heading, options: [{ value, text }] }].
 * Returns { groups, hidden }, where hidden is how many more there are than the limit.
 * The option with the value "keep" is shown past the limit too, when it matches.
 */
export function findOptions(groups, query, limit = Infinity, keep = null) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  let left = limit;
  let hidden = 0;
  const found = groups.map((group) => {
    const all = group.options.filter(({ text }) => words.every((word) => text.toLowerCase().includes(word)));
    const kept = all.slice(left).filter(({ value }) => value === keep);
    const options = [...all.slice(0, left), ...kept];
    left = Math.max(0, left - options.length);
    hidden += all.length - options.length;
    return { ...group, options };
  });
  return { groups: found.filter(({ options }) => options.length), hidden };
}
