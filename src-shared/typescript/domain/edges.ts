/**
 * A node canvas's graph: nodes are connected by edges, each stored once as `{ from, to }`
 * (transmitter port → receiver port), exactly as document v2 stores them. Pure functions: every
 * operation returns a new array (or the same array when nothing changes) and never mutates.
 *
 * Invariants kept by the operations:
 * - a receiver port has at most one edge (`connect` replaces it), so an edge is identified by its
 *   receiver. Only a node that a later build wrote, kept as it was, can have several into one port:
 *   no edit here makes a second one, and `edgeKeyOf` tells them apart;
 * - removing a node or some of its ports removes their edges, on both ends.
 *
 * A tool with twin sockets (`ports.ts` `twinPortId`) says on an edge which socket each end
 * uses (`EdgeSockets`); absent, the side socket. The socket is only where the line is drawn: the
 * edge's ports, and every rule above, are the same whichever socket it uses.
 *
 * Spec: docs/en/architecture/node-canvas/README.md#the-graph (Words: sheets/calculator/GRAPH.md).
 */
import { edgeSockets, type EdgeSockets } from '@shared/format/common/edge-sockets';
import type { Edge, PortRef } from '@shared/format/words';
import { walkDeep, type DeepWalk } from '@shared/utils/deep-walk';

export type { Edge, EdgeSockets, PortRef };

/** The sockets of an edge, with only the twins kept (`{}` for two side sockets) */
export function socketsOf(edge: EdgeSockets | undefined): EdgeSockets {
  return edge ? edgeSockets(edge) : {};
}

function sameSockets(a: EdgeSockets, b: EdgeSockets): boolean {
  return !a.fromTwin === !b.fromTwin && !a.toTwin === !b.toTwin;
}

/** `edge` with its sockets replaced by `sockets` (its other fields kept) */
export function withSockets<E extends Edge>(edge: E, sockets: EdgeSockets): E {
  const { fromTwin: _from, toTwin: _to, ...rest } = edge;
  void _from;
  void _to;
  return { ...rest, ...socketsOf(sockets) } as E;
}

/**
 * The string key of a port, for maps, sets, hover, invalid ports and React keys. Keys are never
 * parsed back: code that needs the node or the port keeps the `PortRef`.
 */
export function portKey({ node, port }: PortRef): string {
  return `${node}::${port}`;
}

export function samePort(a: PortRef, b: PortRef): boolean {
  return a.node === b.node && a.port === b.port;
}

/**
 * Connect `from` to `to`, replacing the receiver's existing edge. The same wire again with other
 * sockets moves it to them, its other fields kept (a converter's parameters)
 */
export function connect(
  edges: readonly Edge[],
  from: PortRef,
  to: PortRef,
  sockets: EdgeSockets = {}
): Edge[] {
  const existing = edges.find(edge => samePort(edge.to, to));
  if (existing && samePort(existing.from, from)) {
    if (sameSockets(existing, sockets)) return edges as Edge[];
    return edges.map(edge => (edge === existing ? withSockets(edge, sockets) : edge));
  }
  return [
    ...edges.filter(edge => edge !== existing),
    {
      from: { node: from.node, port: from.port },
      to: { node: to.node, port: to.port },
      ...socketsOf(sockets),
    },
  ];
}

/** Keep the edges `keep` accepts; the same array when it accepts them all */
function filterEdges(edges: readonly Edge[], keep: (edge: Edge) => boolean): Edge[] {
  const kept = edges.filter(keep);
  return kept.length === edges.length ? (edges as Edge[]) : kept;
}

/** Remove the edge of a receiver port; with `from`, only the one that comes from there */
export function disconnectReceiver(edges: readonly Edge[], to: PortRef, from?: PortRef): Edge[] {
  return filterEdges(
    edges,
    edge => !samePort(edge.to, to) || (from !== undefined && !samePort(edge.from, from))
  );
}

/** Remove every edge from a transmitter port */
export function disconnectTransmitter(edges: readonly Edge[], from: PortRef): Edge[] {
  return filterEdges(edges, edge => !samePort(edge.from, from));
}

/** Remove every edge of a node, on either end */
export function removeNode(edges: readonly Edge[], nodeId: string): Edge[] {
  return filterEdges(edges, edge => edge.from.node !== nodeId && edge.to.node !== nodeId);
}

/**
 * Remove the edges of the node's ports that `keepPort` rejects (inputs dropped by a lower input
 * count, Integer Words words that are deselected), on either end
 */
export function removePorts(
  edges: readonly Edge[],
  nodeId: string,
  keepPort: (port: string) => boolean
): Edge[] {
  const keepEnd = (ref: PortRef) => ref.node !== nodeId || keepPort(ref.port);
  return filterEdges(edges, edge => keepEnd(edge.from) && keepEnd(edge.to));
}

export interface EdgeIndexes {
  /** The edge of each connected receiver port, by `portKey(to)` */
  byReceiver: ReadonlyMap<string, Edge>;
  /** A key of each edge's own: its receiver's, with a number for a port's further edges */
  keys: ReadonlyMap<Edge, string>;
  /** Every edge of each node, on either end, in edge order */
  byNode: ReadonlyMap<string, readonly Edge[]>;
  /** Ids of the nodes each node's outputs feed, one entry per edge, in edge order */
  downstream: ReadonlyMap<string, readonly string[]>;
}

const EMPTY: readonly Edge[] = [];
const indexCache = new WeakMap<readonly Edge[], EdgeIndexes>();

function buildIndexes(edges: readonly Edge[]): EdgeIndexes {
  const byReceiver = new Map<string, Edge>();
  const keys = new Map<Edge, string>();
  const further = new Map<string, number>();
  const byNode = new Map<string, Edge[]>();
  const downstream = new Map<string, string[]>();
  const push = <T>(map: Map<string, T[]>, key: string, value: T) => {
    const list = map.get(key);
    if (list) list.push(value);
    else map.set(key, [value]);
  };

  for (const edge of edges) {
    const receiver = portKey(edge.to);
    if (byReceiver.has(receiver)) {
      const place = (further.get(receiver) ?? 1) + 1;
      further.set(receiver, place);
      keys.set(edge, `${receiver}::${place}`);
    } else {
      byReceiver.set(receiver, edge);
      keys.set(edge, receiver);
    }
    push(byNode, edge.from.node, edge);
    if (edge.to.node !== edge.from.node) push(byNode, edge.to.node, edge);
    push(downstream, edge.from.node, edge.to.node);
  }

  return { byReceiver, keys, byNode, downstream };
}

/**
 * The indexes of an edge list. Edge lists are immutable, so they are built once per list (cached
 * by identity) however many consumers ask.
 */
export function indexEdges(edges: readonly Edge[]): EdgeIndexes {
  let indexes = indexCache.get(edges);
  if (!indexes) {
    indexes = buildIndexes(edges);
    indexCache.set(edges, indexes);
  }
  return indexes;
}

export function edgesByReceiver(edges: readonly Edge[]): ReadonlyMap<string, Edge> {
  return indexEdges(edges).byReceiver;
}

export function edgesByNode(edges: readonly Edge[]): ReadonlyMap<string, readonly Edge[]> {
  return indexEdges(edges).byNode;
}

/** The key of one of `edges`: no two have the same one */
export function edgeKeyOf(edges: readonly Edge[], edge: Edge): string {
  return indexEdges(edges).keys.get(edge) ?? portKey(edge.to);
}

/** The edge feeding a receiver port, if any */
export function edgeTo(edges: readonly Edge[], to: PortRef): Edge | undefined {
  return indexEdges(edges).byReceiver.get(portKey(to));
}

/** The source port of a receiver port, if it is connected */
export function sourceOf(edges: readonly Edge[], to: PortRef): PortRef | undefined {
  return edgeTo(edges, to)?.from;
}

/** Every edge of a node, on either end */
export function nodeEdges(edges: readonly Edge[], nodeId: string): readonly Edge[] {
  return indexEdges(edges).byNode.get(nodeId) ?? EMPTY;
}

/** `ids` and all that is wired to them, in either direction and however far, in the nodes' order */
export function connectedNodes(
  nodes: readonly { id: string }[],
  edges: readonly Edge[],
  ids: readonly string[]
): string[] {
  const reached = new Set(ids);
  // A set's loop goes on to what is added on its way
  for (const id of reached)
    for (const { from, to } of nodeEdges(edges, id)) reached.add(from.node).add(to.node);
  return nodes.filter(({ id }) => reached.has(id)).map(({ id }) => id);
}

/** Whether `target` can be reached from `start` by following edges (transmitter → receiver) */
export function canReach(edges: readonly Edge[], start: string, target: string): boolean {
  const { downstream } = indexEdges(edges);
  const visited = new Set<string>([start]);
  const stack = [start];

  while (stack.length > 0) {
    const nodeId = stack.pop() as string;
    if (nodeId === target) return true;
    for (const next of downstream.get(nodeId) ?? []) {
      if (!visited.has(next)) {
        visited.add(next);
        stack.push(next);
      }
    }
  }

  return false;
}

/** Whether connecting `from` to `to` would close a loop (including a node feeding itself) */
export function wouldCreateLoop(edges: readonly Edge[], from: PortRef, to: PortRef): boolean {
  return canReach(edges, to.node, from.node);
}

/**
 * Loop index of every node that is part of a loop (strongly connected components with more than one
 * node, or a node connected to itself). Nodes in the same loop share an index; nodes in no loop are
 * absent. Loops can't be made in the app; they can only come from older documents.
 */
export function getNodeLoops(edges: readonly Edge[]): Map<string, number> {
  const { downstream } = indexEdges(edges);
  const indexes = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const loops = new Map<string, number>();
  let nextIndex = 0;
  let loopCount = 0;

  // Strongly connected components (Tarjan); returns the node's low link
  function* visit(nodeId: string): DeepWalk<string, number> {
    const index = nextIndex++;
    let lowLink = index;
    indexes.set(nodeId, index);
    stack.push(nodeId);
    onStack.add(nodeId);

    for (const next of downstream.get(nodeId) ?? []) {
      const nextIndexValue = indexes.get(next);
      if (nextIndexValue === undefined) {
        lowLink = Math.min(lowLink, yield next);
      } else if (onStack.has(next)) {
        lowLink = Math.min(lowLink, nextIndexValue);
      }
    }

    if (lowLink === index) {
      const component: string[] = [];
      let member: string;
      do {
        member = stack.pop() as string;
        onStack.delete(member);
        component.push(member);
      } while (member !== nodeId);

      const isSelfConnected = downstream.get(nodeId)?.includes(nodeId) ?? false;
      if (component.length > 1 || isSelfConnected) {
        component.forEach(id => loops.set(id, loopCount));
        loopCount++;
      }
    }

    return lowLink;
  }

  for (const id of downstream.keys()) {
    if (!indexes.has(id)) walkDeep(visit(id), visit);
  }

  return loops;
}

/**
 * Node ids in an evaluation order: every node comes after the nodes that feed it. Edges inside a
 * loop are ignored (a loop's nodes carry no value), so the order exists for every graph. Ties
 * follow the given order (Kahn's algorithm).
 */
export function topologicalOrder(
  nodeIds: readonly string[],
  edges: readonly Edge[],
  loops: ReadonlyMap<string, number> = getNodeLoops(edges)
): string[] {
  const known = new Set(nodeIds);
  const inDegree = new Map<string, number>(nodeIds.map(id => [id, 0]));
  const downstream = new Map<string, string[]>();

  for (const { from, to } of edges) {
    if (!known.has(from.node) || !known.has(to.node)) continue;
    const loop = loops.get(from.node);
    if (loop !== undefined && loop === loops.get(to.node)) continue;
    inDegree.set(to.node, (inDegree.get(to.node) ?? 0) + 1);
    const targets = downstream.get(from.node);
    if (targets) targets.push(to.node);
    else downstream.set(from.node, [to.node]);
  }

  const order: string[] = [];
  const ready = nodeIds.filter(id => inDegree.get(id) === 0);
  // `ready` grows while it is walked (an array iterator reads the length at each step)
  for (const nodeId of ready) {
    order.push(nodeId);
    for (const next of downstream.get(nodeId) ?? []) {
      const degree = (inDegree.get(next) ?? 0) - 1;
      inDegree.set(next, degree);
      if (degree === 0) ready.push(next);
    }
  }

  return order;
}
