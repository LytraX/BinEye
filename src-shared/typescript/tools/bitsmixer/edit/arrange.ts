/**
 * Where a sheet's nodes go when an agent arranges it, and where a node it adds goes: in columns
 * from left to right along the wires (the docs' drawings' layout, drawing-layout.ts), the inputs
 * first and the views last; the parts not wired to each other stacked, in the order their nodes
 * were made. A node added goes beside what it is wired to, on a free spot; nothing else moves.
 */
import type { PortRef } from '@shared/domain/edges';
import { findFreeNear, type Rect } from '@shared/domain/placement';
import { layoutGraph, type NodeSize } from '@shared/docs/drawing-layout';
import type { BmSheet, BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import measured from './measured-node-sizes.json';
import { estimatedSize } from './node-sizes';
import { portsOf } from './wires';

/** The room between columns, and between nodes one over the other */
export const ARRANGE_GAP = { x: 80, y: 40 };
/** The room between two parts not wired to each other */
const PART_GAP = 80;
/**
 * Where a node's ports are, as measured-node-sizes.json has them: the inputs under the title, a
 * row each; the outputs at the foot. The Diff's ports and the Report's output are under its header
 */
const IN_TOP = 45;
/** A view's inputs, under its header */
const VIEW_IN_TOP = 40;
const IN_ROW = 31;
const OUT_FOOT = 22;
const OUT_ROW = 24;
const HEADER_PORTS: Partial<Record<BmUiNode['kind'], { top: number; row: number }>> = {
  'monitor.diff': { top: 69, row: 22 },
  'monitor.report': { top: 41, row: 24 },
};

const VIEWS: ReadonlySet<BmUiNode['kind']> = new Set([
  'monitor.hex',
  'monitor.text',
  'monitor.tree',
  'monitor.check',
  'monitor.entropy',
  'monitor.diff',
  'monitor.report',
  'monitor.image',
  'monitor.save',
]);

/** How far down a node of `height` its port is */
export function portHeight(node: BmUiNode, height: number): NodeSize['portY'] {
  const ports = portsOf(node);
  const rowOf = (port: string, side: 'in' | 'out') => {
    const row = ports.filter(p => p.direction === side).findIndex(p => p.id === port);
    return row < 0 ? 0 : row;
  };
  if (node.kind === 'reroute') return () => height / 2;
  const header = HEADER_PORTS[node.kind];
  const outs = ports.filter(p => p.direction === 'out').length;
  return (port, side) => {
    const row = rowOf(port, side);
    if (header) return header.top + row * header.row;
    if (side === 'in')
      return (
        (VIEWS.has(node.kind) && node.kind !== 'monitor.save' ? VIEW_IN_TOP : IN_TOP) + row * IN_ROW
      );
    return height - OUT_FOOT - (outs - 1 - row) * OUT_ROW;
  };
}

/**
 * The size the canvas draws a node of each kind at first, but an op's, which its title and
 * parameters decide. `estimatedSize` gives some kinds less (an Input 300 px wide, drawn 600), and
 * a sheet arranged by it would have nodes over each other
 */
const DRAWN = new Map(
  Object.values(
    measured as Record<string, { node: { kind: string }; width: number; height: number }>
  )
    .filter(m => m.node.kind !== 'op')
    .map(m => [m.node.kind, m])
);

/** A node's size and where its ports are, before it is measured */
export function nodeSize(node: BmUiNode): NodeSize {
  const estimate = estimatedSize(node);
  const drawn = 'width' in node && node.width ? undefined : DRAWN.get(node.kind);
  const width = Math.max(estimate.width, drawn?.width ?? 0);
  const height = Math.max(estimate.height, drawn?.height ?? 0);
  return { width, height, portY: portHeight(node, height) };
}

/** The sheet's parts that no wire joins, each its nodes' ids, in the order of their first node */
function partsOf(sheet: Pick<BmSheet, 'nodes' | 'edges'>): string[][] {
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
export function arrangedPlaces(
  sheet: Pick<BmSheet, 'nodes' | 'edges'>
): Map<string, { x: number; y: number }> {
  const byId = new Map(sheet.nodes.map(n => [n.id, n]));
  const size = (id: string) => nodeSize(byId.get(id) as BmUiNode);
  const left = sheet.nodes.length ? Math.min(...sheet.nodes.map(n => n.x)) : 0;
  let top = sheet.nodes.length ? Math.min(...sheet.nodes.map(n => n.y)) : 0;
  const places = new Map<string, { x: number; y: number }>();
  for (const ids of partsOf(sheet)) {
    const inPart = new Set(ids);
    const wires: { from: PortRef; to: PortRef }[] = sheet.edges
      .filter(e => inPart.has(e.from.node) && inPart.has(e.to.node))
      .map(({ from, to }) => ({ from, to }));
    const laid = layoutGraph(ids, wires, size, ARRANGE_GAP, id =>
      VIEWS.has((byId.get(id) as BmUiNode).kind)
    );
    for (const [id, at] of laid.places) places.set(id, { x: left + at.x, y: top + at.y });
    top += laid.height + PART_GAP;
  }
  return places;
}

const rectOf = (n: BmUiNode): Rect => ({ x: n.x, y: n.y, ...estimatedSize(n) });

/**
 * The new places of some of a sheet's nodes, laid out by the wires between them, from where they
 * start or the free spot nearest to it: the others stay, and nothing is put over them
 */
export function arrangedAmong(
  sheet: Pick<BmSheet, 'nodes' | 'edges'>,
  ids: readonly string[]
): Map<string, { x: number; y: number }> {
  const chosen = new Set(ids);
  const nodes = sheet.nodes.filter(n => chosen.has(n.id));
  const places = arrangedPlaces({ nodes, edges: sheet.edges });
  const drawn = (n: BmUiNode, at: { x: number; y: number }): Rect => {
    const { width, height } = nodeSize(n);
    return { x: at.x, y: at.y, width, height };
  };
  const laid = nodes.map(n => drawn(n, places.get(n.id) ?? n));
  if (!laid.length) return places;
  const x = Math.min(...laid.map(r => r.x));
  const y = Math.min(...laid.map(r => r.y));
  const width = Math.max(...laid.map(r => r.x + r.width)) - x;
  const height = Math.max(...laid.map(r => r.y + r.height)) - y;
  const others = sheet.nodes.filter(n => !chosen.has(n.id)).map(n => drawn(n, n));
  const free = findFreeNear({ width, height }, others, { x, y });
  return new Map(
    [...places].map(([id, at]) => [id, { x: at.x + free.x - x, y: at.y + free.y - y }])
  );
}

/**
 * Where a node added to a sheet goes: right of the node that feeds it, or left of the one it feeds,
 * on the first free spot near there; with neither, right of everything. `others` are the sheet's
 * nodes that stay where they are
 */
export function placeNear(
  node: BmUiNode,
  others: readonly BmUiNode[],
  edges: BmSheet['edges']
): { x: number; y: number } {
  const size = estimatedSize(node);
  const rects = others.filter(n => n.id !== node.id).map(rectOf);
  const byId = new Map(others.map(n => [n.id, n]));
  const feeder = edges.find(e => e.to.node === node.id && byId.has(e.from.node));
  const fed = edges.find(e => e.from.node === node.id && byId.has(e.to.node));
  let preferred: { x: number; y: number };
  if (feeder) {
    const from = byId.get(feeder.from.node) as BmUiNode;
    preferred = { x: from.x + estimatedSize(from).width + ARRANGE_GAP.x, y: from.y };
  } else if (fed) {
    const to = byId.get(fed.to.node) as BmUiNode;
    preferred = { x: to.x - size.width - ARRANGE_GAP.x, y: to.y };
  } else {
    const right = Math.max(0, ...rects.map(r => r.x + r.width));
    const top = rects.length ? Math.min(...rects.map(r => r.y)) : 0;
    preferred = { x: rects.length ? right + ARRANGE_GAP.x : 0, y: top };
  }
  return findFreeNear(size, rects, preferred);
}
