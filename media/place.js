/**
 * Where each row is in the list. headings: for each row the heading above it or null, or null when there are none.
 * Returns { height, top(index), indexAt(y) }. A point on a heading belongs to the row under it.
 */
export function place(headings, count, rowHeight, headingHeight) {
  const headingsUpTo = headings && new Uint32Array(count);
  let total = 0;
  if (headings) for (let i = 0; i < count; i++) headingsUpTo[i] = total += headings[i] ? 1 : 0;
  const top = (index) => index * rowHeight + (headings ? headingsUpTo[index] * headingHeight : 0);
  return {
    height: count * rowHeight + total * headingHeight,
    top,
    indexAt(y) {
      let low = 0;
      let high = count - 1;
      while (low < high) {
        const middle = (low + high) >> 1;
        if (top(middle) + rowHeight > y) high = middle; else low = middle + 1;
      }
      return low;
    },
  };
}

/** Where to scroll sideways so that x is in sight, with some room around it. It moves no further than needed. */
export const keepInSight = (x, left, width, room) => Math.max(0, Math.min(Math.max(left, x + room - width), x - room));
