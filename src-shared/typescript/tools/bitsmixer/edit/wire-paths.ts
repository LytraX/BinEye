/**
 * Where a sheet's wires run before they are drawn: the sides they take by where their nodes are,
 * and the nodes each passes behind. The curve is the canvas's (domain/wire-curve.ts); the nodes'
 * sizes and their ports' heights are the ones a node is placed by (node-sizes.ts, port-places.ts)
 */
import type { EdgeSockets, PortRef } from '@shared/domain/edges';
import type { Rect } from '@shared/domain/placement';
import { spreadAroundTitle } from '@shared/domain/twin-places';
import {
  angleNormal,
  curveBetween,
  curveCrosses,
  twinAngle,
  type Curve,
  type CurveEnd,
} from '@shared/domain/wire-curve';
import { goesDown } from '@shared/domain/wire-sides';
import { unnamedNodeTitle } from '@shared/tools/bitsmixer/node-titles';
import { givenName } from '@shared/tools/bitsmixer/projection/node-names';
import type { BmEdge, BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { textWidth } from '@shared/utils/text-width';
import { estimatedSize, type SizeFacts } from './node-sizes';
import { portHeight } from './port-places';
import { hasTwinSockets, portsOf } from './wires';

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
interface Drawn {
  node: BmUiNode;
  width: number;
  height: number;
  ends: Map<string, CurveEnd>;
}

const endKey = (side: 'in' | 'out', port: string, twin: boolean) => `${side} ${twin} ${port}`;

/** A sheet's nodes at their places, which `put` changes, and the wires between them */
export class WirePaths {
  private readonly nodes: ReadonlyMap<string, BmUiNode>;
  private readonly moved = new Map<string, { x: number; y: number }>();
  private readonly drawn = new Map<string, Drawn>();
  private lastHiding = '';

  constructor(
    nodes: readonly BmUiNode[],
    private readonly sourceOf: SizeFacts['sourceOf']
  ) {
    this.nodes = new Map(nodes.map(n => [n.id, n]));
  }

  put(id: string, at: { x: number; y: number }): void {
    this.moved.set(id, at);
  }

  /** The sockets of a wire between two nodes: those given, and the others by where the nodes are */
  socketsAt({ from, to }: Pick<BmEdge, 'from' | 'to'>, given: GivenEnds = {}): EdgeSockets {
    const [a, b] = [this.drawnOf(from.node), this.drawnOf(to.node)];
    if (!a || !b) return {};
    const down = goesDown(this.rectOf(a), this.rectOf(b));
    return {
      ...((given.fromTwin ?? down) && hasTwinSockets(a.node.kind) ? { fromTwin: true } : {}),
      ...((given.toTwin ?? down) && hasTwinSockets(b.node.kind) ? { toTwin: true } : {}),
    };
  }

  /** The nodes a wire passes behind, but the two it joins; only those of `among`, where given */
  behind(edge: BmEdge, among?: ReadonlySet<string>): string[] {
    const curve = this.curveOf(edge);
    return curve ? this.under(edge, among).filter(id => this.crosses(curve, id)) : [];
  }

  /** Whether a wire passes behind any node, or any of `among` */
  hidden(edge: BmEdge, among?: ReadonlySet<string>): boolean {
    const curve = this.curveOf(edge);
    if (!curve) return false;
    const ids = this.under(edge, among);
    // Over a search of places, the node in the way of one is mostly in the way of the next
    if (ids.includes(this.lastHiding) && this.crosses(curve, this.lastHiding)) return true;
    const hiding = ids.find(id => this.crosses(curve, id));
    if (hiding !== undefined) this.lastHiding = hiding;
    return hiding !== undefined;
  }

  private under({ from, to }: BmEdge, among?: ReadonlySet<string>): string[] {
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
  curveOf(edge: BmEdge): Curve | null {
    const from = this.endOf(edge.from, 'out', edge.fromTwin === true);
    const to = this.endOf(edge.to, 'in', edge.toTwin === true);
    return from && to && curveBetween(from, to);
  }

  private endOf({ node, port }: PortRef, side: 'in' | 'out', twin: boolean): CurveEnd | null {
    const drawn = this.drawnOf(node);
    const end = drawn?.ends.get(endKey(side, port, twin));
    if (!drawn || !end) return null;
    const { x, y } = this.rectOf(drawn);
    return { ...end, x: x + end.x, y: y + end.y };
  }

  private rectOf({ node, width, height }: Drawn): Rect {
    const { x, y } = this.moved.get(node.id) ?? node;
    return { x, y, width, height };
  }

  private drawnOf(id: string): Drawn | undefined {
    const node = this.nodes.get(id);
    if (!node || this.drawn.has(id)) return this.drawn.get(id);
    const size = estimatedSize(node, { sourceOf: this.sourceOf });
    const drawn = { node, ...size, ends: this.endsOf(node, size) };
    this.drawn.set(id, drawn);
    return drawn;
  }

  private endsOf(
    node: BmUiNode,
    { width, height }: { width: number; height: number }
  ): Map<string, CurveEnd> {
    const ends = new Map<string, CurveEnd>();
    const heightOf = portHeight(node, height);
    for (const side of ['in', 'out'] as const) {
      const ports = portsOf(node)
        .filter(p => p.direction === side)
        .map(({ id }) => ({ id, y: heightOf(id, side) }));
      for (const { id, y } of ports) {
        let end: CurveEnd = { x: side === 'in' ? 0 : width, y, angle: side === 'in' ? 180 : 0 };
        if (node.kind === 'reroute') {
          const angle = side === 'in' ? node.angleIn : node.angleOut;
          const out = angleNormal(angle);
          end = { x: ((1 + out.x) / 2) * width, y: ((1 + out.y) / 2) * height, angle };
        }
        ends.set(endKey(side, id, false), end);
      }
      if (!hasTwinSockets(node.kind)) continue;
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
  private besideTitle(node: BmUiNode, width: number, count: number): number[] | null {
    const ref = 'source' in node && node.source ? this.sourceOf?.(node.source) : undefined;
    const title = givenName(node) ?? unnamedNodeTitle(node, ref);
    const wide = Math.min(textWidth(title, TITLE_FONT), width - 64);
    return spreadAroundTitle(count, width, (width - wide) / 2, wide, TWIN_HIT);
  }
}

/** A wire, and the nodes it passes behind */
export interface WireBehind {
  edge: BmEdge;
  nodes: string[];
}

/**
 * The wires of a sheet that pass behind nodes they aren't wired to: each wire `whole` names or that
 * joins a node of `placed`, with every such node; another wire, with the nodes of `placed` alone
 */
export function wiresBehind(
  sheet: { nodes: readonly BmUiNode[]; edges: readonly BmEdge[] },
  sourceOf: SizeFacts['sourceOf'],
  placed: ReadonlySet<string>,
  whole: (edge: BmEdge) => boolean = () => false
): WireBehind[] {
  const paths = new WirePaths(sheet.nodes, sourceOf);
  return sheet.edges.flatMap(edge => {
    const all = placed.has(edge.from.node) || placed.has(edge.to.node) || whole(edge);
    const nodes = paths.behind(edge, all ? undefined : placed);
    return nodes.length ? [{ edge, nodes }] : [];
  });
}
