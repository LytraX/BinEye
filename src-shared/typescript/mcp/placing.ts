/**
 * Where what a call's edits add goes, once all are made, in either tool: a node added without a
 * place by what it is wired to, the sides of the wires by where their nodes are, and what the reply
 * says of nodes over others and of wires behind them
 */
import { placeNear, rectOf } from '../domain/arrange';
import { portKey, samePort, type Edge, type PortRef } from '../domain/edges';
import type { NodeRects } from '../domain/frames';
import { rectsOverlap, type Rect } from '../domain/placement';
import {
  wiresBehind,
  type GivenEnds,
  type NodeDrawing,
  type PlacedNode,
} from '../domain/wire-paths';

export interface Found {
  sheet: string;
  id: string;
}

/** A wire that passes behind nodes it isn't wired to, its ends as `connect` takes them */
export interface BehindWire {
  from: string;
  to: string;
  nodes: string[];
}

/** A node put over others: SHEET/NODE, and those others' */
export interface NodeOver {
  node: string;
  nodes: string[];
}

const refOf = ({ sheet, id }: Found) => `${sheet}/${id}`;

/** The nodes a call added, moved or resized, and the wires it made, as its edits go */
export class Placing {
  /** The nodes added without a place: they go beside what they're wired to, once all are made */
  readonly unplaced: Found[] = [];
  /** The nodes added, moved or resized, by SHEET/NODE */
  readonly placed = new Map<string, Found>();
  /** Those added or moved: their wires follow where they are */
  private readonly moved = new Set<string>();
  /** The wires the call made, by the sheet and the port they go into, with the ends it chose */
  private readonly wired = new Map<string, { from: PortRef; ends: GivenEnds; had?: GivenEnds }>();

  added(found: Found, hasPlace: boolean): void {
    if (!hasPlace) this.unplaced.push(found);
    this.put(found);
  }

  /** Put where an edit says: not placed again once all are made */
  movedTo(found: Found): void {
    const at = this.unplaced.findIndex(one => refOf(one) === refOf(found));
    if (at >= 0) this.unplaced.splice(at, 1);
    this.put(found);
  }

  resized(found: Found): void {
    this.placed.set(refOf(found), found);
  }

  private put(found: Found): void {
    this.placed.set(refOf(found), found);
    this.moved.add(refOf(found));
  }

  /** `had`: the ends of the same wire where it was there before, kept while its nodes stay */
  made(sheet: string, from: PortRef, to: PortRef, ends: GivenEnds, had?: GivenEnds): void {
    const key = `${sheet}/${portKey(to)}`;
    const before = this.wired.get(key);
    const again = before && samePort(before.from, from);
    this.wired.set(key, { from, ends, had: again ? before.had : had });
  }

  /** The ends the call chose of a wire it made; undefined for another wire */
  madeEnds(sheet: string, edge: Pick<Edge, 'from' | 'to'>): GivenEnds | undefined {
    const made = this.wired.get(`${sheet}/${portKey(edge.to)}`);
    return made && samePort(made.from, edge.from) ? made.ends : undefined;
  }

  /** The chosen ends of a wire whose sides follow the places: one made, or of a node put */
  endsOf(sheet: string, edge: Edge): GivenEnds | null {
    const put = [edge.from, edge.to].some(({ node }) => this.moved.has(`${sheet}/${node}`));
    const ends = this.madeEnds(sheet, edge);
    if (!ends) return put ? {} : null;
    const had = this.wired.get(`${sheet}/${portKey(edge.to)}`)?.had;
    return put ? ends : { ...had, ...ends };
  }
}

export interface DrawnSheet<N extends PlacedNode, E extends Edge> {
  nodes: readonly N[];
  edges: readonly E[];
  drawing: NodeDrawing<N>;
}

/** The nodes' places, at the sizes they'll be drawn at */
export const rectsOf = <N extends PlacedNode, E extends Edge>(on: DrawnSheet<N, E>): NodeRects =>
  new Map(on.nodes.map(node => [node.id, rectOf(node, on.drawing)]));

/** The document a call edits: its sheets as they are now, and the two changes placing makes */
export interface PlacedDocument<N extends PlacedNode, E extends Edge> {
  sheet(id: string): DrawnSheet<N, E> | undefined;
  /** The sheets the call changed */
  touched(): readonly string[];
  move(sheet: string, id: string, x: number, y: number): void;
  /** Gives the wires `given` has ends for their sides by where their nodes are */
  side(sheet: string, given: (edge: E) => GivenEnds | null): void;
}

/** The wires of a sheet that pass behind nodes, as `wiresBehind` finds them (wire-paths.ts) */
export function behindOn<N extends PlacedNode, E extends Edge>(
  sheet: string,
  on: DrawnSheet<N, E>,
  placed: ReadonlySet<string>,
  made?: (edge: E) => boolean
): BehindWire[] {
  const port = ({ node, port }: PortRef) => `${sheet}/${node}.${port}`;
  return wiresBehind(on, on.drawing, placed, made).map(({ edge, nodes }) => ({
    from: port(edge.from),
    to: port(edge.to),
    nodes: nodes.map(id => `${sheet}/${id}`),
  }));
}

/** The nodes of `placed` that lie over others of their sheet, at the sizes they'll be drawn at */
function overOthers<N extends PlacedNode, E extends Edge>(
  doc: PlacedDocument<N, E>,
  placed: ReadonlyMap<string, Found>
): NodeOver[] {
  return [...placed].flatMap(([called, { sheet, id }]) => {
    const on = doc.sheet(sheet);
    const node = on?.nodes.find(n => n.id === id);
    if (!on || !node) return [];
    const at = rectOf(node, on.drawing);
    const under = on.nodes.filter(n => n.id !== id && rectsOverlap(at, rectOf(n, on.drawing)));
    return under.length ? [{ node: called, nodes: under.map(n => `${sheet}/${n.id}`) }] : [];
  });
}

/** Places what the edits added, and says what lies over and behind what */
export function settle<N extends PlacedNode, E extends Edge>(
  placing: Placing,
  doc: PlacedDocument<N, E>,
  /** The places of a sheet's frames that a node isn't in, while the nodes of `rects` have theirs */
  apart: (sheet: string, node: string, rects: NodeRects) => readonly Rect[]
): { over: NodeOver[]; behind: BehindWire[] } {
  const waiting = new Set(placing.unplaced.map(refOf));
  // In the order they were added, each beside those that have a place
  for (const found of placing.unplaced) {
    const { sheet, id } = found;
    waiting.delete(refOf(found));
    const on = doc.sheet(sheet);
    const node = on?.nodes.find(n => n.id === id);
    if (!on || !node) continue;
    const others = on.nodes.filter(n => n.id !== id && !waiting.has(`${sheet}/${n.id}`));
    const rects = rectsOf({ ...on, nodes: others });
    const at = placeNear(
      node,
      others,
      on.edges,
      on.drawing,
      edge => placing.endsOf(sheet, edge),
      apart(sheet, id, rects)
    );
    doc.move(sheet, id, at.x, at.y);
  }
  const behind: BehindWire[] = [];
  for (const sheet of doc.touched()) {
    doc.side(sheet, edge => placing.endsOf(sheet, edge));
    const on = doc.sheet(sheet);
    if (!on) continue;
    const placed = new Set(
      [...placing.placed.values()].flatMap(p => (p.sheet === sheet ? p.id : []))
    );
    const made = (edge: E) => placing.madeEnds(sheet, edge) !== undefined;
    behind.push(...behindOn(sheet, on, placed, made));
  }
  return { over: overOthers(doc, placing.placed), behind };
}

/** The place and the size of each node added, by what the reply calls it */
export function placesOf<N extends PlacedNode, E extends Edge>(
  doc: PlacedDocument<N, E>,
  added: Readonly<Record<string, string>>
): Record<string, { x: number; y: number; width: number; height: number }> {
  return Object.fromEntries(
    Object.entries(added).flatMap(([as, ref]) => {
      const [sheet, id] = ref.split('/');
      const on = doc.sheet(sheet);
      const node = on?.nodes.find(n => n.id === id);
      return on && node ? [[as, rectOf(node, on.drawing)]] : [];
    })
  );
}
