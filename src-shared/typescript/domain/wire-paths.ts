/**
 * Where a sheet's wires run before they are drawn: the sides they take by where their nodes are,
 * and the nodes each passes behind. The curve is the canvas's (wire-curve.ts); what a node looks
 * like is each tool's own to say (`NodeDrawing`)
 */
import { textWidth } from '../utils/text-width';
import { withSockets, type Edge, type EdgeSockets, type PortRef } from './edges';
import type { Rect } from './placement';
import { spreadAroundTitle } from './twin-places';
import {
  angleNormal,
  curveBetween,
  curveCrosses,
  twinAngle,
  type Curve,
  type CurveEnd,
} from './wire-curve';
import { goesDown } from './wire-sides';

export interface PlacedNode {
  id: string;
  x: number;
  y: number;
}

type PortSide = 'in' | 'out';

/** What a tool's nodes look like, as far as a layout asks: their sizes may be known or estimated */
export interface NodeDrawing<N extends PlacedNode> {
  size(node: N): { width: number; height: number };
  ports(node: N): readonly { id: string; direction: PortSide }[];
  /** How far down a node of `height` its port is */
  portHeight(node: N, height: number): (port: string, side: PortSide) => number;
  title(node: N): string;
  /** A view goes in the last column */
  isView(node: N): boolean;
  /** Whether its ports have twins on the top and the bottom */
  hasTwins(node: N): boolean;
  /** The sides of a bend, a dot whose wires come in and go out by any */
  angles(node: N): { angleIn: number; angleOut: number } | null;
}

/** The ends of a wire somebody chose, each a twin or not; one left out follows the places */
export interface GivenEnds {
  fromTwin?: boolean;
  toTwin?: boolean;
}

/** How far inside a node a wire runs before it is said to pass behind it: its size is an estimate */
const BRUSH = 16;
/** The header's font, and a twin's dot under the pointer */
const TITLE_FONT = 13;
const TWIN_HIT = 18;

/** A node's size, and its ports' places in it, each worked out once */
interface Drawn<N> {
  node: N;
  width: number;
  height: number;
  ends: Map<string, CurveEnd>;
}

const endKey = (side: 'in' | 'out', port: string, twin: boolean) => `${side} ${twin} ${port}`;

/** A sheet's nodes at their places, which `put` changes, and the wires between them */
export class WirePaths<N extends PlacedNode> {
  private readonly nodes: ReadonlyMap<string, N>;
  private readonly moved = new Map<string, { x: number; y: number }>();
  private readonly drawn = new Map<string, Drawn<N>>();
  private lastHiding = '';

  constructor(
    nodes: readonly N[],
    private readonly drawing: NodeDrawing<N>
  ) {
    this.nodes = new Map(nodes.map(n => [n.id, n]));
  }

  put(id: string, at: { x: number; y: number }): void {
    this.moved.set(id, at);
  }

  /** The sockets of a wire between two nodes: those given, and the others by where the nodes are */
  socketsAt({ from, to }: Pick<Edge, 'from' | 'to'>, given: GivenEnds = {}): EdgeSockets {
    const [a, b] = [this.drawnOf(from.node), this.drawnOf(to.node)];
    if (!a || !b) return {};
    const down = goesDown(this.rectOf(a), this.rectOf(b));
    return {
      ...((given.fromTwin ?? down) && this.drawing.hasTwins(a.node) ? { fromTwin: true } : {}),
      ...((given.toTwin ?? down) && this.drawing.hasTwins(b.node) ? { toTwin: true } : {}),
    };
  }

  /** The nodes a wire passes behind, but the two it joins; only those of `among`, where given */
  behind(edge: Edge, among?: ReadonlySet<string>): string[] {
    const curve = this.curveOf(edge);
    return curve ? this.under(edge, among).filter(id => this.crosses(curve, id)) : [];
  }

  /** Whether a wire passes behind any node, or any of `among` */
  hidden(edge: Edge, among?: ReadonlySet<string>): boolean {
    const curve = this.curveOf(edge);
    if (!curve) return false;
    const ids = this.under(edge, among);
    // Over a search of places, the node in the way of one is mostly in the way of the next
    if (ids.includes(this.lastHiding) && this.crosses(curve, this.lastHiding)) return true;
    const hiding = ids.find(id => this.crosses(curve, id));
    if (hiding !== undefined) this.lastHiding = hiding;
    return hiding !== undefined;
  }

  private under({ from, to }: Edge, among?: ReadonlySet<string>): string[] {
    return [...(among ?? this.nodes.keys())].filter(id => id !== from.node && id !== to.node);
  }

  private crosses(curve: Curve, id: string): boolean {
    const drawn = this.drawnOf(id);
    if (!drawn) return false;
    const { x, y, width, height } = this.rectOf(drawn);
    // A Reroute is smaller than the margin twice
    const inset = Math.min(BRUSH, width / 4, height / 4);
    return curveCrosses(curve, {
      x: x + inset,
      y: y + inset,
      width: width - 2 * inset,
      height: height - 2 * inset,
    });
  }

  /** The curve the canvas draws for a wire; null where a node or a port of it isn't there */
  curveOf(edge: Edge): Curve | null {
    const from = this.endOf(edge.from, 'out', edge.fromTwin === true);
    const to = this.endOf(edge.to, 'in', edge.toTwin === true);
    return from && to && curveBetween(from, to);
  }

  private endOf({ node, port }: PortRef, side: PortSide, twin: boolean): CurveEnd | null {
    const drawn = this.drawnOf(node);
    const end = drawn?.ends.get(endKey(side, port, twin));
    if (!drawn || !end) return null;
    const { x, y } = this.rectOf(drawn);
    return { ...end, x: x + end.x, y: y + end.y };
  }

  private rectOf({ node, width, height }: Drawn<N>): Rect {
    const { x, y } = this.moved.get(node.id) ?? node;
    return { x, y, width, height };
  }

  private drawnOf(id: string): Drawn<N> | undefined {
    const node = this.nodes.get(id);
    if (!node || this.drawn.has(id)) return this.drawn.get(id);
    const size = this.drawing.size(node);
    const drawn = { node, ...size, ends: this.endsOf(node, size) };
    this.drawn.set(id, drawn);
    return drawn;
  }

  private endsOf(
    node: N,
    { width, height }: { width: number; height: number }
  ): Map<string, CurveEnd> {
    const ends = new Map<string, CurveEnd>();
    const heightOf = this.drawing.portHeight(node, height);
    const angles = this.drawing.angles(node);
    const hasTwins = this.drawing.hasTwins(node);
    for (const side of ['in', 'out'] as const) {
      const ports = this.drawing
        .ports(node)
        .filter(p => p.direction === side)
        .map(({ id }) => ({ id, y: heightOf(id, side) }));
      for (const { id, y } of ports) {
        let end: CurveEnd = { x: side === 'in' ? 0 : width, y, angle: side === 'in' ? 180 : 0 };
        if (angles) {
          const angle = side === 'in' ? angles.angleIn : angles.angleOut;
          const out = angleNormal(angle);
          end = { x: ((1 + out.x) / 2) * width, y: ((1 + out.y) / 2) * height, angle };
        }
        ends.set(endKey(side, id, false), end);
      }
      if (!hasTwins) continue;
      const places = side === 'in' ? this.besideTitle(node, width, ports.length) : null;
      [...ports]
        .sort((a, b) => a.y - b.y)
        .forEach(({ id }, i, { length }) =>
          ends.set(endKey(side, id, true), {
            x: places?.[i] ?? (width * (i + 1)) / (length + 1),
            y: side === 'in' ? 0 : height,
            angle: twinAngle(side === 'in' ? 'receiver' : 'transmitter'),
            twin: true,
          })
        );
    }
    return ends;
  }

  /** Where the input twins stand beside the title, which is in the middle of the header */
  private besideTitle(node: N, width: number, count: number): number[] | null {
    const wide = Math.min(textWidth(this.drawing.title(node), TITLE_FONT), width - 64);
    return spreadAroundTitle(count, width, (width - wide) / 2, wide, TWIN_HIT);
  }
}

/** The wires with the sides of those `given` has ends for, by where the nodes are; the same list when none changes */
export function sidedEdges<N extends PlacedNode, E extends Edge>(
  edges: readonly E[],
  paths: WirePaths<N>,
  given: (edge: E) => GivenEnds | null
): readonly E[] {
  let changed = false;
  const next = edges.map(edge => {
    const ends = given(edge);
    const sockets = ends && paths.socketsAt(edge, ends);
    if (!sockets || (sockets.fromTwin === edge.fromTwin && sockets.toTwin === edge.toTwin))
      return edge;
    changed = true;
    return withSockets(edge, sockets);
  });
  return changed ? next : edges;
}

/** A wire, and the nodes it passes behind */
export interface WireBehind<E extends Edge = Edge> {
  edge: E;
  nodes: string[];
}

/**
 * The wires of a sheet that pass behind nodes they aren't wired to: each wire `whole` names or that
 * joins a node of `placed`, with every such node; another wire, with the nodes of `placed` alone
 */
export function wiresBehind<N extends PlacedNode, E extends Edge>(
  sheet: { nodes: readonly N[]; edges: readonly E[] },
  drawing: NodeDrawing<N>,
  placed: ReadonlySet<string>,
  whole: (edge: E) => boolean = () => false
): WireBehind<E>[] {
  const paths = new WirePaths(sheet.nodes, drawing);
  return sheet.edges.flatMap(edge => {
    const all = placed.has(edge.from.node) || placed.has(edge.to.node) || whole(edge);
    const nodes = paths.behind(edge, all ? undefined : placed);
    return nodes.length ? [{ edge, nodes }] : [];
  });
}
