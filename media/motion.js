/** Open or close something that has the "moves" class. CSS plays the movement, and a closing element cannot be used. */
export function show(node, isOpen) {
  node.hidden = !isOpen;
  node.inert = !isOpen;
}

/** A time of tokens.css in milliseconds. Reduce Motion makes it 0. */
export function timeOf(node, name) {
  const time = getComputedStyle(node).getPropertyValue(name).trim();
  return parseFloat(time) * (time.endsWith('ms') ? 1 : 1000);
}
export const easeOf = (node) => getComputedStyle(node).getPropertyValue('--ease').trim() || 'ease-out';

/** New content in a place that is already open: it fades in and comes up a little. */
export function appear(...nodes) {
  for (const node of nodes) {
    const duration = timeOf(node, '--open');
    if (duration) node.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration, easing: easeOf(node) });
  }
}
