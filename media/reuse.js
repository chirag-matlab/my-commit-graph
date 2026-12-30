/**
 * Keeps the elements of a list that did not change, because making them again is what makes scrolling slow.
 * items: [{ id, from, make }]. An element is made again when any value in "from" is another one than before.
 */
export function reuser() {
  let kept = new Map();
  return (items) => {
    const next = new Map();
    for (const { id, from, make } of items) {
      const old = kept.get(id);
      const isSame = old && old.from.length === from.length && from.every((value, i) => value === old.from[i]);
      next.set(id, isSame ? old : { from, node: make() });
    }
    kept = next;
    return [...next.values()].map(({ node }) => node);
  };
}

/** Give a parent these children in this order, and touch only the ones that are new, gone or moved. */
export function setChildren(parent, nodes) {
  const wanted = new Set(nodes);
  for (const child of [...parent.childNodes]) if (!wanted.has(child)) child.remove();
  let at = parent.firstChild;
  for (const node of nodes) {
    if (node === at) at = at.nextSibling;
    else parent.insertBefore(node, at);
  }
}
