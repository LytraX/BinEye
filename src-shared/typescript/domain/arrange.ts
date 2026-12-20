/**
 * Where a sheet's nodes go when an agent arranges it, and where a node it adds goes: in columns
 * from left to right along the wires (the docs' drawings' layout, drawing-layout.ts), the inputs
 * first and the views last; the parts not wired to each other stacked, in the order their nodes
 * were made. A node added goes beside what it is wired to, on a free spot; nothing else moves.
 */
import { layoutGraph, type NodeSize } from '../docs/drawing-layout';
import { withSockets, type Edge, type PortRef } from './edges';
import { BESIDE_GAP, besideWired, findFreeNear, type Rect } from './placement';
import { WirePaths, type GivenEnds, type NodeDrawing, type PlacedNode } from './wire-paths';

interface Sheet<N extends PlacedNode> {
  nodes: readonly N[];
  edges: readonly Edge[];
}

/** The room between columns, and between nodes one over the other */
export const ARRANGE_GAP = { x: BESIDE_GAP, y: 40 };
/** The room between two parts not wired to each other */
const PART_GAP = 80;
/** A node's size and where its ports are, before it is drawn */
function sizeWithPorts<N extends PlacedNode>(node: N, drawing: NodeDrawing<N>): NodeSize {
  const { width, height } = drawing.size(node);
  return { width, height, portY: drawing.portHeight(node, height) };
}

/** Where a node is, by its size before it is drawn */
export function rectOf<N extends PlacedNode>(node: N, drawing: NodeDrawing<N>): Rect {
  const { width, height } = drawing.size(node);
  return { x: node.x, y: node.y, width, height };
}

/** The sheet's parts that no wire joins, each its nodes' ids, in the order of their first node */
function partsOf(sheet: Sheet<PlacedNode>): string[][] {
  const part = new Map(sheet.nodes.map(n => [n.id, n.id]));
  const find = (id: string): string => {
    let at = id;
    while (part.get(at) !== at) at = part.get(at) as string;
    return at;
  };
  for (const { from, to } of sheet.edges) {
    if (!part.has(from.node) || !part.has(to.node)) continue;
    const [a, b] = [find(from.node), find(to.node)];
    if (a !== b) part.set(b, a);
  }
  const parts = new Map<string, string[]>();
  for (const n of sheet.nodes) {
    const root = find(n.id);
    parts.set(root, [...(parts.get(root) ?? []), n.id]);
  }
  return [...parts.values()];
}

/** Each node's new place: the parts one under the other, from where the sheet's nodes start */
export function arrangedPlaces<N extends PlacedNode>(
  sheet: Sheet<N>,
  drawing: NodeDrawing<N>
): Map<string, { x: number; y: number }> {
  const byId = new Map(sheet.nodes.map(n => [n.id, n]));
  const size = (id: string) => sizeWithPorts(byId.get(id) as N, drawing);
  const left = sheet.nodes.length ? Math.min(...sheet.nodes.map(n => n.x)) : 0;
  let top = sheet.nodes.length ? Math.min(...sheet.nodes.map(n => n.y)) : 0;
  const places = new Map<string, { x: number; y: number }>();
  for (const ids of partsOf(sheet)) {
    const inPart = new Set(ids);
    const wires: { from: PortRef; to: PortRef }[] = sheet.edges
      .filter(e => inPart.has(e.from.node) && inPart.has(e.to.node))
      .map(({ from, to }) => ({ from, to }));
    const laid = layoutGraph(ids, wires, size, ARRANGE_GAP, id =>
      drawing.isView(byId.get(id) as N)
    );
    // A wire that passes over the nodes is the highest thing of its part: counted from there, the
    // nodes would go lower each time the sheet is arranged
    const highest = Math.min(...[...laid.places.values()].map(({ y }) => y));
    for (const [id, at] of laid.places) places.set(id, { x: left + at.x, y: top + at.y - highest });
    top += laid.height - highest + PART_GAP;
  }
  return places;
}

/**
 * The new places of some of a sheet's nodes, laid out by the wires between them, from where they
 * start or the free spot nearest to it: the others stay, and nothing is put over them
 */
export function arrangedAmong<N extends PlacedNode>(
  sheet: Sheet<N>,
  ids: readonly string[],
  drawing: NodeDrawing<N>
): Map<string, { x: number; y: number }> {
  const chosen = new Set(ids);
  const nodes = sheet.nodes.filter(n => chosen.has(n.id));
  const places = arrangedPlaces({ nodes, edges: sheet.edges }, drawing);
  const laid = nodes.map(n => rectOf({ ...n, ...places.get(n.id) }, drawing));
  if (!laid.length) return places;
  const x = Math.min(...laid.map(r => r.x));
  const y = Math.min(...laid.map(r => r.y));
  const width = Math.max(...laid.map(r => r.x + r.width)) - x;
  const height = Math.max(...laid.map(r => r.y + r.height)) - y;
  const others = sheet.nodes.filter(n => !chosen.has(n.id)).map(n => rectOf(n, drawing));
  const free = findFreeNear({ width, height }, others, { x, y });
  return new Map(
    [...places].map(([id, at]) => [id, { x: at.x + free.x - x, y: at.y + free.y - y }])
  );
}

/**
 * Where a node added to a sheet goes: right of the node that feeds it, or left of the one it feeds,
 * on the first free spot near there; with neither, right of everything. A spot where its wires pass
 * behind no node, and it lies over no wire, comes first; then one that lies over no wire. `others`
 * are the sheet's nodes that stay where they are; `given` says which wires follow where their nodes
 * are, and their chosen ends
 */
export function placeNear<N extends PlacedNode, E extends Edge>(
  node: N,
  others: readonly N[],
  edges: readonly E[],
  drawing: NodeDrawing<N>,
  given: (edge: E) => GivenEnds | null = () => null
): { x: number; y: number } {
  const { width, height } = drawing.size(node);
  const size = { width, height };
  const byId = new Map(others.map(n => [n.id, n]));
  const rectOfId = new Map(
    others.filter(n => n.id !== node.id).map(n => [n.id, rectOf(n, drawing)])
  );
  const rects = [...rectOfId.values()];
  const preferred = besideWired(node.id, size, rectOfId, edges);
  const paths = new WirePaths([...byId.values(), node], drawing);
  const drawn = (edge: E) => {
    const ends = given(edge);
    return ends ? withSockets(edge, paths.socketsAt(edge, ends)) : edge;
  };
  const isOwn = ({ from, to }: E) => from.node === node.id || to.node === node.id;
  const own = edges.filter(isOwn);
  const passing = edges.filter(edge => !isOwn(edge)).map(drawn);
  const itself = new Set([node.id]);
  const overNone = (x: number, y: number) => {
    paths.put(node.id, { x, y });
    return !passing.some(edge => paths.hidden(edge, itself));
  };
  const ownClear = (x: number, y: number) => {
    paths.put(node.id, { x, y });
    return !own.some(edge => paths.hidden(drawn(edge)));
  };
  const clear = (x: number, y: number) => ownClear(x, y) && overNone(x, y);
  const place = findFreeNear(size, rects, preferred, { suits: clear });
  return clear(place.x, place.y)
    ? place
    : findFreeNear(size, rects, preferred, { suits: overNone });
}
