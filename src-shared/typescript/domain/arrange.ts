/**
 * Where a sheet's nodes go when an agent arranges it, and where a node it adds goes: in columns
 * from left to right along the wires (the docs' drawings' layout, drawing-layout.ts), the inputs
 * first and the views last; the parts not wired to each other stacked, in the order their nodes
 * were made, and each frame's nodes together. A node added goes beside what it is wired to, on a free spot; nothing else moves.
 */
import { layoutGraph, type NodeSize } from '../docs/drawing-layout';
import type { SheetFrame } from '../format/common/frames';
import { withSockets, type Edge, type PortRef } from './edges';
import { hull, isSubset, outwards, refittedFrames } from './frames';
import { BESIDE_GAP, besideWired, findFreeNear, type Rect } from './placement';
import { WirePaths, type GivenEnds, type NodeDrawing, type PlacedNode } from './wire-paths';

interface Sheet<N extends PlacedNode> {
  nodes: readonly N[];
  edges: readonly Edge[];
  frames?: readonly SheetFrame[];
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

type Places = Map<string, { x: number; y: number }>;
type Wire = Pick<Edge, 'from' | 'to'>;

/** The parts that no wire joins, each its nodes' ids, in the order of their first node */
function partsOf(ids: readonly string[], wires: readonly Wire[]): string[][] {
  const part = new Map(ids.map(id => [id, id]));
  const find = (id: string): string => {
    let at = id;
    while (part.get(at) !== at) at = part.get(at) as string;
    return at;
  };
  for (const { from, to } of wires) {
    if (!part.has(from.node) || !part.has(to.node)) continue;
    const [a, b] = [find(from.node), find(to.node)];
    if (a !== b) part.set(b, a);
  }
  const parts = new Map<string, string[]>();
  for (const id of ids) {
    const root = find(id);
    parts.set(root, [...(parts.get(root) ?? []), id]);
  }
  return [...parts.values()];
}

const crosses = (a: ReadonlySet<string>, b: ReadonlySet<string>) =>
  [...a].some(id => b.has(id)) && !isSubset(a, b) && !isSubset(b, a);

/**
 * The nodes that stay together: each frame's, the inner ones first. Of two frames with some of the
 * same nodes the smaller keeps its own, and the nodes of both stay apart from the others
 */
function blocksOf(owns: readonly ReadonlySet<string>[]): ReadonlySet<string>[] {
  const blocks: ReadonlySet<string>[] = [];
  for (const own of owns) {
    let all = own;
    for (let met; (met = blocks.find(block => crosses(block, all))); )
      all = new Set([...all, ...met]);
    if (all.size && !blocks.some(block => block.size === all.size && isSubset(block, all)))
      blocks.push(all);
  }
  return blocks;
}

/** What is laid out as one: a node, or a frame with all that is in it, its corner at 0, 0 */
interface Item {
  size: NodeSize;
  isView: boolean;
  /** Each of its nodes' places in it */
  places: Places;
}

/** The items one part under the other, each in columns along the wires, from 0, 0 */
function laidOut(items: ReadonlyMap<string, Item>, wires: readonly Wire[]): Places {
  const item = (id: string) => items.get(id) as Item;
  const places: Places = new Map();
  let top = 0;
  for (const ids of partsOf([...items.keys()], wires)) {
    const inPart = new Set(ids);
    const own = wires
      .filter(({ from, to }) => inPart.has(from.node) && inPart.has(to.node))
      .map(({ from, to }) => ({ from, to }));
    const laid = layoutGraph(
      ids,
      own,
      id => item(id).size,
      ARRANGE_GAP,
      id => item(id).isView
    );
    // A wire that passes over the nodes is the highest thing of its part: counted from there, the
    // nodes would go lower each time the sheet is arranged
    const highest = Math.min(...[...laid.places.values()].map(({ y }) => y));
    for (const [id, at] of laid.places)
      for (const [node, inside] of item(id).places)
        places.set(node, { x: at.x + inside.x, y: top + at.y - highest + inside.y });
    top += laid.height - highest + PART_GAP;
  }
  return places;
}

/**
 * Each node's new place: the parts one under the other, from where the sheet's nodes start. A frame
 * goes as one node would, with its own nodes laid out in it
 */
export function arrangedPlaces<N extends PlacedNode>(
  sheet: Sheet<N>,
  drawing: NodeDrawing<N>
): Places {
  const nodes = new Map(sheet.nodes.map(n => [n.id, n]));
  if (!nodes.size) return new Map();
  const before = new Map(sheet.nodes.map(n => [n.id, rectOf(n, drawing)]));
  const frames = outwards(sheet.frames ?? [], before);
  const blocks = blocksOf(frames.map(({ own }) => own));
  const rectsAt = (places: Places) =>
    new Map([...places].map(([id, at]) => [id, { ...(before.get(id) as Rect), ...at }]));

  const itemOf = (id: string): Item => {
    const node = nodes.get(id) as N;
    return {
      size: sizeWithPorts(node, drawing),
      isView: drawing.isView(node),
      places: new Map([[id, { x: 0, y: 0 }]]),
    };
  };

  /** The nodes laid out by the wires among them, those of each of `within` together */
  const laidIn = (ids: readonly string[], within: readonly ReadonlySet<string>[]): Places => {
    const outer = within.filter(b => !within.some(o => o.size > b.size && isSubset(b, o)));
    const items = new Map<string, Item>();
    /** The item that has a node, and what its ports are called there */
    const itemAt = new Map<string, string>();
    for (const id of ids) {
      if (itemAt.has(id)) continue;
      const block = outer.find(b => b.has(id));
      items.set(id, block ? blockItem(block, within) : itemOf(id));
      for (const one of block ?? [id]) itemAt.set(one, id);
    }
    const portOf = ({ node, port }: PortRef): PortRef | null => {
      const at = itemAt.get(node);
      if (at === undefined) return null;
      return { node: at, port: outer.some(b => b.has(node)) ? JSON.stringify([node, port]) : port };
    };
    const wires = sheet.edges.flatMap(edge => {
      const [from, to] = [portOf(edge.from), portOf(edge.to)];
      return from && to && from.node !== to.node ? [{ from, to }] : [];
    });
    return laidOut(items, wires);
  };

  const blockItem = (block: ReadonlySet<string>, within: readonly ReadonlySet<string>[]): Item => {
    const inner = within.filter(b => b.size < block.size && isSubset(b, block));
    const laid = laidIn(
      sheet.nodes.flatMap(({ id }) => (block.has(id) ? id : [])),
      inner
    );
    const rects = rectsAt(laid);
    const own = frames.flatMap(({ frame, own }) => (own.size && isSubset(own, block) ? frame : []));
    const [first, ...more] = [...refittedFrames(own, before, rects, true), ...rects.values()];
    const { x, y, width, height } = hull(first, ...more);
    const places = new Map(
      [...laid].map(([id, at]) => [id, { x: at.x - Math.floor(x), y: at.y - Math.floor(y) }])
    );
    const portY: NodeSize['portY'] = (port, side) => {
      const [id, name] = JSON.parse(port) as [string, string];
      const at = places.get(id) as { y: number };
      return at.y + sizeWithPorts(nodes.get(id) as N, drawing).portY(name, side);
    };
    return {
      size: { width: Math.ceil(width), height: Math.ceil(height), portY },
      isView: [...block].every(id => drawing.isView(nodes.get(id) as N)),
      places,
    };
  };

  const laid = laidIn([...nodes.keys()], blocks);
  // Counted from the nodes, not from the frames: arranged again, all stays where it is
  const start = (at: Iterable<{ x: number; y: number }>) => {
    const all = [...at];
    return { x: Math.min(...all.map(p => p.x)), y: Math.min(...all.map(p => p.y)) };
  };
  const [was, now] = [start(nodes.values()), start(laid.values())];
  return new Map(
    [...laid].map(([id, { x, y }]) => [id, { x: was.x + x - now.x, y: was.y + y - now.y }])
  );
}

/**
 * The new places of some of a sheet's nodes, laid out by the wires between them, from where they
 * start or the free spot nearest to it: the others stay, and nothing is put over them or into a
 * frame with none of those nodes
 */
export function arrangedAmong<N extends PlacedNode>(
  sheet: Sheet<N>,
  ids: readonly string[],
  drawing: NodeDrawing<N>
): Places {
  const chosen = new Set(ids);
  const nodes = sheet.nodes.filter(n => chosen.has(n.id));
  const before = new Map(sheet.nodes.map(n => [n.id, rectOf(n, drawing)]));
  const frames = outwards(sheet.frames ?? [], before);
  const whole = frames.flatMap(({ frame, own }) =>
    own.size && isSubset(own, chosen) ? frame : []
  );
  const places = arrangedPlaces({ nodes, edges: sheet.edges, frames: whole }, drawing);
  const laid = new Map(nodes.map(n => [n.id, rectOf({ ...n, ...places.get(n.id) }, drawing)]));
  const [first, ...more] = [...laid.values(), ...refittedFrames(whole, before, laid, true)];
  if (!first) return places;
  const { x, y, width, height } = hull(first, ...more);
  const others = [
    ...sheet.nodes.filter(n => !chosen.has(n.id)).map(n => rectOf(n, drawing)),
    ...frames.flatMap(({ frame, own }) => ([...own].some(id => chosen.has(id)) ? [] : frame)),
  ];
  const free = findFreeNear({ width, height }, others, { x, y });
  return new Map(
    [...places].map(([id, at]) => [id, { x: at.x + free.x - x, y: at.y + free.y - y }])
  );
}

/**
 * Where a node added to a sheet goes: right of the node that feeds it, or left of the one it feeds,
 * on the first free spot near there; with neither, right of everything. A spot where its wires pass
 * behind no node, and it lies over no wire, comes first; then one that lies over no wire. `others`
 * are the sheet's nodes that stay where they are, `apart` the places of the frames it isn't put
 * into; `given` says which wires follow where their nodes are, and their chosen ends
 */
export function placeNear<N extends PlacedNode, E extends Edge>(
  node: N,
  others: readonly N[],
  edges: readonly E[],
  drawing: NodeDrawing<N>,
  given: (edge: E) => GivenEnds | null = () => null,
  apart: readonly Rect[] = []
): { x: number; y: number } {
  const { width, height } = drawing.size(node);
  const size = { width, height };
  const byId = new Map(others.map(n => [n.id, n]));
  const rectOfId = new Map(
    others.filter(n => n.id !== node.id).map(n => [n.id, rectOf(n, drawing)])
  );
  const rects = [...rectOfId.values(), ...apart];
  const preferred = besideWired(node.id, size, rectOfId, edges, apart);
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
