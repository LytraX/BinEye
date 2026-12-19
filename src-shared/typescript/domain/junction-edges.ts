/**
 * A junction is only a bend in the wires: it's made in a wire, deleting it does not delete wires,
 * and what a node gets through junctions is what the wire's real start sends. Pure functions: the
 * caller's array is untouched.
 */
import { edgeTo, socketsOf, withSockets, type Edge, type PortRef } from '@shared/domain/edges';
import { JUNCTION_IN, JUNCTION_OUT } from '@shared/format/common/junction';
import { JUNCTION_SIZE } from '@shared/format/common/junction';
import type { Point } from '@shared/domain/geometry';

/**
 * `edges` with `nodeId`'s edges dissolved: each wire that left the junction is re-attached to the
 * source of the wire that entered it, on the sockets the two had at their far ends, with what it
 * has of its own (its receiver's converter). With nothing
 * in, its wires have no source to carry on from and leave with it.
 */
export function dissolveNodeEdges(edges: readonly Edge[], nodeId: string): Edge[] {
  if (!edges.some(e => e.from.node === nodeId || e.to.node === nodeId)) return [...edges];
  const incoming = edges.find(e => e.to.node === nodeId && e.to.port === JUNCTION_IN);
  const affected = edges.filter(e => e.from.node === nodeId && e.from.port === JUNCTION_OUT);
  const kept = edges.filter(e => e.from.node !== nodeId && e.to.node !== nodeId);
  if (!incoming) return kept;
  return [
    ...kept,
    ...affected.map(e =>
      withSockets(
        { ...e, from: { ...incoming.from } },
        { fromTwin: incoming.fromTwin, toTwin: e.toTwin }
      )
    ),
  ];
}

/**
 * `edges` with `edge` run through the new junction `nodeId`: into it and out again, each far end on
 * the socket it had. What the wire has of its own (its receiver's converter) stays on its last part
 */
export function splitEdgeAt(edges: readonly Edge[], edge: Edge, nodeId: string): Edge[] {
  return [
    ...edges.filter(e => e !== edge),
    {
      from: edge.from,
      to: { node: nodeId, port: JUNCTION_IN },
      ...socketsOf({ fromTwin: edge.fromTwin }),
    },
    withSockets({ ...edge, from: { node: nodeId, port: JUNCTION_OUT } }, { toTwin: edge.toTwin }),
  ];
}

/** The top-left corner of a junction whose middle is at `at` */
export function junctionCornerAt(at: Point): Point {
  return { x: Math.round(at.x - JUNCTION_SIZE / 2), y: Math.round(at.y - JUNCTION_SIZE / 2) };
}

/**
 * The port a wire from `from` really starts at, walking back through junctions: `null` when it
 * starts at a junction with nothing on its input. Junctions wired in a circle (only a document
 * made by hand has them) have no start either: the walk ends where it began, at `from`.
 */
export function sourceThroughJunctions(
  edges: readonly Edge[],
  from: PortRef,
  isJunction: (nodeId: string) => boolean
): PortRef | null {
  const passed = new Set<string>();
  let at = from;
  while (isJunction(at.node)) {
    if (passed.has(at.node)) return from;
    passed.add(at.node);
    const before = edgeTo(edges, { node: at.node, port: JUNCTION_IN });
    if (!before) return null;
    at = before.from;
  }
  return at;
}

/**
 * The wires as if there were no junctions between their ends: each receiver's edge leaves the port
 * its wire really starts at, and one with no start isn't there, as for a free input. A junction's
 * own input is a receiver like any other. Drawing isn't in it: the edges carry no sockets.
 */
export function edgesThroughJunctions(
  edges: readonly Edge[],
  isJunction: (nodeId: string) => boolean
): Edge[] {
  return edges.flatMap(({ from, to }) => {
    const source = sourceThroughJunctions(edges, from, isJunction);
    return source ? [{ from: source, to }] : [];
  });
}
