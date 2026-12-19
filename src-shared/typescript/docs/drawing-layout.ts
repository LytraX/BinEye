/**
 * Where a graph's nodes go, from their sizes alone: in columns by their depth, each beside what
 * it feeds. Nothing is measured, so the drawing is the same wherever it's drawn, and the document
 * that *Open in BitsMixer* makes has the same arrangement with its own nodes' sizes.
 */
import type { PortRef } from './drawing';

export interface NodeSize {
  width: number;
  height: number;
  /** How far under the node's top a port is */
  portY: (port: string, side: 'in' | 'out') => number;
}

/**
 * Where a wire is straight, to keep clear of a column's nodes: across a column it passes, and from
 * its own node to the edge of the column, when a wider node stands there too
 */
export interface Lane {
  left: number;
  right: number;
  y: number;
  /** Beside its own node, not across a column it passes */
  own?: boolean;
}

export interface LaidOut {
  places: Map<string, { x: number; y: number }>;
  /** The lanes of each wire that has some, from left to right, by its place among the wires */
  lanes: Map<number, Lane[]>;
  width: number;
  height: number;
}

interface Wire {
  from: PortRef;
  to: PortRef;
}

/**
 * Each node's column: after everything that feeds it, and no further from what it feeds than that;
 * those `last` says of that feed nothing, in the last column
 */
function columnsOf(
  ids: readonly string[],
  wires: readonly Wire[],
  last: (id: string) => boolean
): Map<string, number> {
  const depth = new Map<string, number>();
  const depthOf = (id: string): number => {
    const known = depth.get(id);
    if (known !== undefined) return known;
    depth.set(id, 0);
    const before = wires.filter(w => w.to.node === id).map(w => depthOf(w.from.node) + 1);
    const d = Math.max(0, ...before);
    depth.set(id, d);
    return d;
  };
  ids.forEach(depthOf);
  // What nothing feeds stands right before the first node it feeds
  for (const id of ids) {
    if (wires.some(w => w.to.node === id)) continue;
    const after = wires.filter(w => w.from.node === id).map(w => depthOf(w.to.node));
    if (after.length) depth.set(id, Math.min(...after) - 1);
  }
  const end = Math.max(0, ...depth.values());
  // Only what feeds nothing: a view a wire leaves stays before what it feeds
  for (const id of ids)
    if (last(id) && !wires.some(w => w.from.node === id) && wires.some(w => w.to.node === id))
      depth.set(id, end);
  return depth;
}

const LANE: NodeSize = { width: 0, height: 0, portY: () => 0 };

/**
 * The graph with a lane in every column that a wire passes, as a node without a size: the wire
 * goes from lane to lane, and no node is put over it
 */
function withLanes(
  nodes: readonly string[],
  wires: readonly Wire[],
  column: Map<string, number>
): { ids: string[]; links: Wire[]; lanesOf: Map<number, string[]> } {
  const ids = [...nodes];
  const links: Wire[] = [];
  const lanesOf = new Map<number, string[]>();
  const columnOf = (id: string) => column.get(id) ?? 0;
  wires.forEach((wire, i) => {
    let from = wire.from;
    const lanes: string[] = [];
    for (let c = columnOf(wire.from.node) + 1; c < columnOf(wire.to.node); c++) {
      const id = `lane ${i} ${c}`;
      const port = { node: id, port: '' };
      column.set(id, c);
      lanes.push(id);
      links.push({ from, to: port });
      from = port;
    }
    links.push({ from, to: wire.to });
    if (lanes.length) lanesOf.set(i, lanes);
  });
  ids.push(...[...lanesOf.values()].flat());
  return { ids, links, lanesOf };
}

export function layoutGraph(
  nodes: readonly string[],
  nodeWires: readonly Wire[],
  sizeOf: (id: string) => NodeSize,
  gap: { x: number; y: number },
  /** The nodes that go in the last column, after everything else: a sheet's views */
  lastColumn: (id: string) => boolean = () => false
): LaidOut {
  const column = columnsOf(nodes, nodeWires, lastColumn);
  const { ids, links: wires, lanesOf } = withLanes(nodes, nodeWires, column);
  const isLane = (id: string) => !nodes.includes(id);
  const sizes = new Map(ids.map(id => [id, isLane(id) ? LANE : sizeOf(id)]));
  const size = (id: string) => sizes.get(id) as NodeSize;
  const last = Math.max(0, ...column.values());
  const places = new Map<string, { x: number; y: number }>();

  // From the last column back: each node as high as makes its first wire straight, in the order of
  // the ports they feed
  for (let c = last; c >= 0; c--) {
    const here = ids
      .filter(id => column.get(id) === c)
      .map((id, order) => {
        const feeds = wires
          .filter(w => w.from.node === id && places.has(w.to.node))
          .map(w => {
            const port = (places.get(w.to.node) as { y: number }).y;
            return {
              port: port + size(w.to.node).portY(w.to.port, 'in'),
              from: w.from.port,
              lane: isLane(w.to.node),
            };
          })
          .sort((a, b) => a.port - b.port);
        // Beside a node it feeds, rather than beside the lane of a wire that goes further
        const first = feeds.find(feed => !feed.lane) ?? feeds[0];
        const fed = wires.findIndex(w => w.to.node === id);
        return first
          ? { id, port: feeds[0].port, y: first.port - size(id).portY(first.from, 'out'), order }
          : { id, port: 0, y: 0, order: fed };
      })
      .sort((a, b) => a.port - b.port || a.order - b.order);
    let free = -Infinity;
    const tops = here.map(({ id, y }) => {
      const top = Math.max(y, free);
      free = top + size(id).height + gap.y;
      return top;
    });
    // What had to move down moves the column up by half of it: the wires bend to both sides
    const shift = tops.reduce((sum, top, i) => sum + top - here[i].y, 0) / (here.length || 1);
    here.forEach(({ id }, i) => places.set(id, { x: 0, y: tops[i] - shift }));
  }

  const lines = new Map<string, Lane>();
  const edges = new Map<string, number>();
  let x = 0;
  for (let c = 0; c <= last; c++) {
    const here = ids.filter(id => column.get(id) === c);
    if (here.every(isLane)) continue;
    const width = Math.max(...here.map(id => size(id).width));
    for (const id of here) {
      edges.set(id, x + width);
      if (isLane(id)) lines.set(id, { left: x, right: x + width, y: 0 });
      // What feeds the graph stands at its column's right edge, beside what it feeds; the rest at
      // the left one, so the wires into it are of one length
      const fed = wires.some(w => w.to.node === id);
      (places.get(id) as { x: number }).x = fed ? x : x + width - size(id).width;
    }
    x += width + gap.x;
  }
  const top = Math.min(...ids.map(id => (places.get(id) as { y: number }).y));
  for (const place of places.values()) place.y = Math.round(place.y - top);
  const lanes = new Map<number, Lane[]>();
  nodeWires.forEach(({ from }, i) => {
    const { x: left, y } = places.get(from.node) as { x: number; y: number };
    const end = left + size(from.node).width;
    const edge = edges.get(from.node) ?? end;
    const own =
      end < edge
        ? [{ left: end, right: edge, y: y + size(from.node).portY(from.port, 'out'), own: true }]
        : [];
    const passed = (lanesOf.get(i) ?? []).flatMap(id => {
      const lane = lines.get(id);
      return lane ? [{ ...lane, y: places.get(id)?.y ?? 0 }] : [];
    });
    if (own.length || passed.length) lanes.set(i, [...own, ...passed]);
  });
  for (const id of lines.keys()) places.delete(id);
  return {
    places,
    lanes,
    width: Math.max(0, x - gap.x),
    height: Math.max(...nodes.map(id => (places.get(id) as { y: number }).y + size(id).height)),
  };
}
