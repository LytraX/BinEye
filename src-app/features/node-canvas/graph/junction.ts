/**
 * Removing a node from a graph: its edges dissolve (task 160). A junction is only a bend in the
 * wires, so deleting it does not delete wires: the wire into it carries on to each wire that
 * left it (a junction with nothing in has nothing to carry on, and its wires leave with it).
 * A graph whose nodes keep their edges themselves (no junction) is returned as it was.
 */
import type { Edge } from './edges';
import { JUNCTION_IN, JUNCTION_OUT } from '../nodes/junction';

/**
 * `edges` with `nodeId`'s edges dissolved: each wire that left the node is re-attached to the
 * source of the wire that entered it. Pure: the caller's array is untouched, and a new one is
 * returned only when something changed.
 */
export function dissolveNodeEdges(edges: readonly Edge[], nodeId: string): Edge[] {
  if (!edges.some(e => e.from.node === nodeId || e.to.node === nodeId)) return [...edges];
  const incoming = edges.find(e => e.to.node === nodeId && e.to.port === JUNCTION_IN);
  const affected = edges.filter(e => e.from.node === nodeId && e.from.port === JUNCTION_OUT);
  const kept = edges.filter(e => e.from.node !== nodeId && e.to.node !== nodeId);
  // Nothing entering the junction: its outgoing wires have no source to carry on from
  if (!incoming) return kept;
  return [...kept, ...affected.map(e => ({ from: { ...incoming.from }, to: { ...e.to } }))];
}
