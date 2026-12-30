/** Open or close something that has the "moves" class. CSS plays the movement, and a closing element cannot be used. */
export function show(node, isOpen) {
  node.hidden = !isOpen;
  node.inert = !isOpen;
}

/** New content in a place that is already open: it fades in and comes up a little. Reduce Motion makes the time 0. */
export function appear(...nodes) {
  for (const node of nodes) {
    const time = getComputedStyle(node).getPropertyValue('--open').trim();
    const duration = parseFloat(time) * (time.endsWith('ms') ? 1 : 1000);
    if (duration) node.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration, easing: getComputedStyle(node).getPropertyValue('--ease').trim() || 'ease-out' });
  }
}
