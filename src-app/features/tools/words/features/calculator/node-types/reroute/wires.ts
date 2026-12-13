/**
 * Wires through Reroutes: where a node's value really comes from, and what a Reroute carries. The
 * calculator asks here wherever it goes from an input to its source, so every rule, value and edit
 * works the same through any number of them. Spec: REROUTE.md.
 */
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { edgeTo, nodeEdges, type Edge, type PortRef } from '@features/node-canvas/graph/edges';
import {
  edgesThroughJunctions,
  sourceThroughJunctions,
} from '@features/node-canvas/graph/junction';
import { JUNCTION_IN, JUNCTION_OUT } from '@features/node-canvas/nodes/junction';
import { isKind, kindOf, modelOf } from '../models';
import { portCarries, type PortCarries } from '../port-shapes';

const NO_REROUTES: ReadonlySet<string> = new Set();
const rerouteIds = new WeakMap<readonly CalculatorNode[], ReadonlySet<string>>();

function reroutesOf(nodes: readonly CalculatorNode[]): ReadonlySet<string> {
  let ids = rerouteIds.get(nodes);
  if (!ids) {
    const found = nodes.filter(node => isKind(node, 'reroute')).map(node => node.id);
    ids = found.length > 0 ? new Set(found) : NO_REROUTES;
    rerouteIds.set(nodes, ids);
  }
  return ids;
}

const resolved = new WeakMap<
  readonly Edge[],
  { reroutes: ReadonlySet<string>; edges: readonly Edge[] }
>();

/**
 * The sheet's edges with the Reroutes taken out: every input's edge leaves the port that really
 * sends its value, and an input fed by a Reroute with nothing in it has none, as a free one. The
 * very `edges` on a sheet without Reroutes, and the same array until an edge or the set of
 * Reroutes changes, so what reads it doesn't draw again when a node only moves.
 */
export function sourceEdges(
  nodes: readonly CalculatorNode[],
  edges: readonly Edge[]
): readonly Edge[] {
  const reroutes = reroutesOf(nodes);
  if (reroutes.size === 0) return edges;
  const last = resolved.get(edges);
  if (
    last &&
    last.reroutes.size === reroutes.size &&
    [...reroutes].every(id => last.reroutes.has(id))
  ) {
    return last.edges;
  }
  const next = edgesThroughJunctions(edges, id => reroutes.has(id));
  resolved.set(edges, { reroutes, edges: next });
  return next;
}

function carriesAt(nodes: readonly CalculatorNode[], ref: PortRef): PortCarries | null {
  const node = nodes.find(n => n.id === ref.node);
  const port =
    node &&
    modelOf(node)
      ?.ports(node)
      .find(def => def.id === ref.port);
  if (!node || !port || isKind(node, 'reroute')) return null;
  return portCarries(kindOf(node), isKind(node, 'operation') ? node.operation : undefined, port);
}

/** What the nodes a Reroute feeds take, through other Reroutes; `null` when it feeds none */
function carriesBelow(
  nodes: readonly CalculatorNode[],
  edges: readonly Edge[],
  rerouteId: string
): PortCarries | null {
  const reroutes = reroutesOf(nodes);
  const passed = new Set([rerouteId]);
  const queue = [rerouteId];
  for (const id of queue) {
    for (const { from, to } of nodeEdges(edges, id)) {
      if (from.node !== id) continue;
      if (!reroutes.has(to.node)) {
        const taken = carriesAt(nodes, to);
        if (taken) return taken;
      } else if (!passed.has(to.node)) {
        passed.add(to.node);
        queue.push(to.node);
      }
    }
  }
  return null;
}

/**
 * What a port sends: its own kind's word, and for a Reroute its source's. With no source, what
 * the same wire feeds elsewhere decides, as they all get what is wired in later; `null` when
 * nothing decides yet, and any wire fits.
 */
export function carriesFrom(
  nodes: readonly CalculatorNode[],
  edges: readonly Edge[],
  from: PortRef
): PortCarries | null {
  const reroutes = reroutesOf(nodes);
  if (!reroutes.has(from.node)) return carriesAt(nodes, from);
  const source = sourceThroughJunctions(edges, from, id => reroutes.has(id));
  // Reroutes in a circle, which only a file has: the walk came back, and all of them feed the same
  if (source && reroutes.has(source.node)) return carriesBelow(nodes, edges, from.node);
  if (source) return carriesAt(nodes, source);

  let first = from.node;
  for (let before = edgeTo(edges, { node: first, port: JUNCTION_IN }); before; ) {
    first = before.from.node;
    before = edgeTo(edges, { node: first, port: JUNCTION_IN });
  }
  return carriesBelow(nodes, edges, first);
}

/**
 * What a port takes from a new wire: its own kind's word, and for a Reroute what it feeds (the
 * wire it has now would be replaced, so its source says nothing); `null` when anything fits
 */
export function carriesInto(
  nodes: readonly CalculatorNode[],
  edges: readonly Edge[],
  to: PortRef
): PortCarries | null {
  return reroutesOf(nodes).has(to.node)
    ? carriesBelow(nodes, edges, to.node)
    : carriesAt(nodes, to);
}

/** What a Reroute carries now, on both its sockets */
export function rerouteCarries(
  nodes: readonly CalculatorNode[],
  edges: readonly Edge[],
  rerouteId: string
): PortCarries | null {
  return carriesFrom(nodes, edges, { node: rerouteId, port: JUNCTION_OUT });
}
