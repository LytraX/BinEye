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

export interface LaidOut {
  places: Map<string, { x: number; y: number }>;
  width: number;
  height: number;
}

interface Wire {
  from: PortRef;
  to: PortRef;
}

/** Each node's column: after everything that feeds it, and no further from what it feeds than that */
function columnsOf(ids: readonly string[], wires: readonly Wire[]): Map<string, number> {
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
  return depth;
}

export function layoutGraph(
  ids: readonly string[],
  wires: readonly Wire[],
  sizeOf: (id: string) => NodeSize,
  gap: { x: number; y: number }
): LaidOut {
  const column = columnsOf(ids, wires);
  const sizes = new Map(ids.map(id => [id, sizeOf(id)]));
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
            return { port: port + size(w.to.node).portY(w.to.port, 'in'), from: w.from.port };
          })
          .sort((a, b) => a.port - b.port);
        const [first] = feeds;
        const fed = wires.findIndex(w => w.to.node === id);
        return first
          ? { id, port: first.port, y: first.port - size(id).portY(first.from, 'out'), order }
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

  let x = 0;
  for (let c = 0; c <= last; c++) {
    const here = ids.filter(id => column.get(id) === c);
    if (!here.length) continue;
    const width = Math.max(...here.map(id => size(id).width));
    for (const id of here) {
      // What feeds the graph stands at its column's right edge, beside what it feeds; the rest at
      // the left one, so the wires into it are of one length
      const fed = wires.some(w => w.to.node === id);
      (places.get(id) as { x: number }).x = fed ? x : x + width - size(id).width;
    }
    x += width + gap.x;
  }
  const top = Math.min(...ids.map(id => (places.get(id) as { y: number }).y));
  for (const place of places.values()) place.y = Math.round(place.y - top);
  return {
    places,
    width: Math.max(0, x - gap.x),
    height: Math.max(...ids.map(id => (places.get(id) as { y: number }).y + size(id).height)),
  };
}
