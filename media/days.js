const DAY_MS = 86_400_000;
const WEEK = 7;

/** Calendar days, not periods of 24 hours, because a day with a clock change is longer or shorter. */
const dayNumber = (date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS;

/**
 * The heading above each row, or null when the row is under the heading before it. A row without a time is work of today.
 * A heading never goes back to a newer day, so a commit from a wrong clock cannot repeat one.
 */
export function dayHeadings(rows, now) {
  const today = dayNumber(now);
  const weekday = new Intl.DateTimeFormat('en-GB', { weekday: 'long' });
  const fullDay = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  let current = Infinity;
  return rows.map(({ time }) => {
    const date = time ? new Date(time * 1000) : now;
    const day = Math.min(dayNumber(date), today);
    if (day >= current) return null;
    current = day;
    const age = today - day;
    if (age < 2) return ['Today', 'Yesterday'][age];
    return (age < WEEK ? weekday : fullDay).format(date);
  });
}
