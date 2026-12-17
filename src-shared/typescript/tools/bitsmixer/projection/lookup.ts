/**
 * A sheet's node by its id, and the wire into a port, by an index made once for each array: the
 * projection looks them up for every node and wire, so a search each time grows with the square of
 * the sheet. A sheet's arrays aren't changed in place once made (the stores make new ones, as
 * `flowOf`'s memo counts on); one that grew since is indexed again.
 */
import type { PortRef } from '../../../format/words';
import type { BmEdge, BmUiNode } from './sheet';

interface Index<T> {
  length: number;
  byKey: Map<string, T>;
}

const nodeIndexes = new WeakMap<readonly BmUiNode[], Index<BmUiNode>>();
const edgeIndexes = new WeakMap<readonly BmEdge[], Index<BmEdge>>();
const intoIndexes = new WeakMap<readonly BmEdge[], Index<BmEdge[]>>();

function indexOf<T>(
  indexes: WeakMap<readonly T[], Index<T>>,
  items: readonly T[],
  key: (item: T) => string
): Map<string, T> {
  let index = indexes.get(items);
  if (!index || index.length !== items.length) {
    const byKey = new Map<string, T>();
    // The first one wins, as `find` gives it
    for (const item of items) if (!byKey.has(key(item))) byKey.set(key(item), item);
    index = { length: items.length, byKey };
    indexes.set(items, index);
  }
  return index.byKey;
}

const portKey = ({ node, port }: PortRef) => `${node}\u0000${port}`;

export function nodeIn(nodes: readonly BmUiNode[], id: string): BmUiNode | undefined {
  return indexOf(nodeIndexes, nodes, node => node.id).get(id);
}

/** The wire into a port (an input has one at most) */
export function edgeTo(edges: readonly BmEdge[], to: PortRef): BmEdge | undefined {
  return indexOf(edgeIndexes, edges, edge => portKey(edge.to)).get(portKey(to));
}

/** The wires into a node's ports, in the sheet's order */
export function edgesInto(edges: readonly BmEdge[], node: string): readonly BmEdge[] {
  let index = intoIndexes.get(edges);
  if (!index || index.length !== edges.length) {
    const byKey = new Map<string, BmEdge[]>();
    for (const edge of edges) {
      const list = byKey.get(edge.to.node);
      if (list) list.push(edge);
      else byKey.set(edge.to.node, [edge]);
    }
    index = { length: edges.length, byKey };
    intoIndexes.set(edges, index);
  }
  return index.byKey.get(node) ?? [];
}
