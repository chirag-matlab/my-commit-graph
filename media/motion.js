/** Open or close something that has the "moves" class. CSS plays the movement, and a closing element cannot be used. */
export function show(node, isOpen) {
  node.hidden = !isOpen;
  node.inert = !isOpen;
}
