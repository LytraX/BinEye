/**
 * What a frame does on a sheet, for the canvas, an agent's edits and *Arrange* alike: the place it
 * takes around nodes, what is inside it, and the list's changes. Pure; the nodes come as their
 * rects by id, as they're drawn or as they're estimated.
 *
 * What is inside is told from the places at that moment and kept nowhere: a node whose centre is in
 * the frame, and a frame wholly in it.
 */
import { COLOUR_NAMES, colourNameOf, type ColourName } from '@shared/format/common/colour-names';
import {
  cleanFrameTitle,
  FRAME_MIN_HEIGHT,
  FRAME_MIN_WIDTH,
  FRAMES_MAX,
  type SheetFrame,
} from '@shared/format/common/frames';
import { sameData } from '@shared/utils/same-data';
import { movedTo, type Point } from './geometry';
import { findFreeNear, rectsOverlap, type Bounds, type Rect } from './placement';

/** The room between a frame's edges and what it's put around */
export const FRAME_PADDING = 24;
/** The height of the title's bar, at the top inside the frame */
export const FRAME_BAR_HEIGHT = 28;

export type NodeRects = ReadonlyMap<string, Rect>;

/** What tells where a frame is: the document's own, or the canvas's while one is dragged */
type Placed = Pick<SheetFrame, 'id'> & Rect;

/** The frame's colour as this build draws it */
export const frameColour = (frame: Pick<SheetFrame, 'colour'>): ColourName =>
  colourNameOf(frame.colour) ?? COLOUR_NAMES[0];

function isInFrame(frame: Rect, { x, y, width, height }: Rect): boolean {
  const cx = x + width / 2;
  const cy = y + height / 2;
  return (
    cx >= frame.x && cx <= frame.x + frame.width && cy >= frame.y && cy <= frame.y + frame.height
  );
}

export const nodesInFrame = (frame: Rect, nodes: NodeRects): string[] =>
  [...nodes].flatMap(([id, node]) => (isInFrame(frame, node) ? id : []));

const holds = (outer: Rect, inner: Rect) =>
  inner.x >= outer.x &&
  inner.y >= outer.y &&
  inner.x + inner.width <= outer.x + outer.width &&
  inner.y + inner.height <= outer.y + outer.height;

/** The other frames wholly inside one */
export function framesInFrame<F extends Placed>(frame: Placed, frames: readonly F[]): F[] {
  return frames.filter(f => f.id !== frame.id && holds(frame, f));
}

/** Larger frames first, so a smaller one is drawn over the one it lies in */
export function framesInDrawOrder(frames: readonly SheetFrame[]): SheetFrame[] {
  return [...frames].sort((a, b) => b.width * b.height - a.width * a.height);
}

/**
 * The frames that go where `nodes` go: those whose nodes are all among them (`some`: any of them),
 * with the frames without nodes that lie in one of those
 */
export function framesOfNodes<F extends Placed>(
  frames: readonly F[],
  rects: NodeRects,
  nodes: ReadonlySet<string>,
  some = false
): F[] {
  const inside = new Map(frames.map(frame => [frame, nodesInFrame(frame, rects)]));
  const full = frames.filter(frame => {
    const ids = inside.get(frame) ?? [];
    return some ? ids.some(id => nodes.has(id)) : ids.length > 0 && ids.every(id => nodes.has(id));
  });
  return frames.filter(
    frame =>
      full.includes(frame) ||
      (!inside.get(frame)?.length && full.some(outer => framesInFrame(outer, [frame]).length))
  );
}

type Size = Pick<Rect, 'width' | 'height'>;

/** Whether a node is in the frames that the one at `was` is in, and in no other */
const inSameFrames = (frames: readonly Rect[], was: Rect) => (now: Rect) =>
  frames.every(frame => isInFrame(frame, now) === isInFrame(frame, was));

/** Where a node goes in another's place, to be in the same frames: its corner, else its middle */
export function inPlaceOf(
  was: Rect,
  size: Size,
  frames: readonly Rect[]
): { x: number; y: number } {
  const { x, y } = was;
  if (inSameFrames(frames, was)({ x, y, ...size })) return { x, y };
  return { x: x + (was.width - size.width) / 2, y: y + (was.height - size.height) / 2 };
}

/** `inPlaceOf`, at a free place near it where there is one in the same frames */
export function freeInPlaceOf(
  was: Rect,
  size: Size,
  frames: readonly Rect[],
  taken: readonly Rect[]
): { x: number; y: number } {
  const same = inSameFrames(frames, was);
  // Nodes in a frame may stand closer together than new ones are placed
  const margin = frames.some(frame => isInFrame(frame, was)) ? 0 : undefined;
  const suits = (x: number, y: number) => same({ x, y, ...size });
  const { x, y } = findFreeNear(size, taken, was, { margin, suits });
  return suits(x, y) ? { x, y } : inPlaceOf(was, size, frames);
}

function around(rects: readonly Rect[]): Rect | null {
  if (!rects.length) return null;
  const left = Math.min(...rects.map(r => r.x));
  const top = Math.min(...rects.map(r => r.y));
  const x = Math.floor(left - FRAME_PADDING);
  const y = Math.floor(top - FRAME_PADDING - FRAME_BAR_HEIGHT);
  const right = Math.max(...rects.map(r => r.x + r.width)) + FRAME_PADDING;
  const bottom = Math.max(...rects.map(r => r.y + r.height)) + FRAME_PADDING;
  return {
    x,
    y,
    width: Math.max(FRAME_MIN_WIDTH, Math.ceil(right) - x),
    height: Math.max(FRAME_MIN_HEIGHT, Math.ceil(bottom) - y),
  };
}

export const isSubset = (a: ReadonlySet<string>, b: ReadonlySet<string>) =>
  a.size <= b.size && [...a].every(id => b.has(id));

/** The frames with the nodes in each, the inner ones first: with fewer nodes, else smaller */
export const outwards = (frames: readonly SheetFrame[], rects: NodeRects) =>
  frames
    .map(frame => ({ frame, own: new Set(nodesInFrame(frame, rects)) }))
    .sort(
      (a, b) =>
        a.own.size - b.own.size || a.frame.width * a.frame.height - b.frame.width * b.frame.height
    );

/** Whether `inner` leaves the title's bar and every edge of `outer` free */
const leavesFree = (outer: Rect, inner: Rect) =>
  inner.x > outer.x &&
  inner.y >= outer.y + FRAME_BAR_HEIGHT &&
  inner.x + inner.width < outer.x + outer.width &&
  inner.y + inner.height < outer.y + outer.height;

const edgesOf = ({ x, y, width, height }: Rect): Bounds => ({
  left: x,
  top: y,
  right: x + width,
  bottom: y + height,
});
const rectOf = ({ left, top, right, bottom }: Bounds): Rect => ({
  x: left,
  y: top,
  width: right - left,
  height: bottom - top,
});

/** The rect around all of them */
export const hull = (first: Rect, ...more: readonly Rect[]): Rect =>
  rectOf(
    more.map(edgesOf).reduce(
      (all, one) => ({
        left: Math.min(all.left, one.left),
        top: Math.min(all.top, one.top),
        right: Math.max(all.right, one.right),
        bottom: Math.max(all.bottom, one.bottom),
      }),
      edgesOf(first)
    )
  );

/** Where a copy with frames goes, all of it: right of what it's a copy of, else below */
export function placeBeside(of: Rect, taken: readonly Rect[]): Point {
  const right = { x: of.x + of.width + FRAME_PADDING, y: of.y };
  if (findFreeNear(of, taken, right, { direction: 'down' }).y === right.y) return right;
  const below = { x: of.x, y: of.y + of.height + FRAME_PADDING };
  return findFreeNear(of, taken, below, { direction: 'down' });
}

/** Whether a frame may take a larger place: one that takes in no node it didn't */
type Free = (place: Rect) => boolean;

const barOf = (rect: Rect): Rect => ({ ...rect, height: FRAME_BAR_HEIGHT });

/**
 * `others`: the nodes that aren't the frame's own. It grows over none, and one that it lies over at
 * `was` already comes neither into it nor under its title by its growing
 */
const freeOf =
  (was: Rect, others: readonly Rect[]): Free =>
  place =>
    others.every(
      node =>
        !rectsOverlap(place, node) ||
        (rectsOverlap(was, node) &&
          (isInFrame(was, node) || !isInFrame(place, node)) &&
          (rectsOverlap(barOf(was), node) || !rectsOverlap(barOf(place), node)))
    );

const othersThan = (own: ReadonlySet<string>, rects: NodeRects): Rect[] =>
  [...rects].flatMap(([id, node]) => (own.has(id) ? [] : node));

/** A rect with a title's bar above it, and no more room */
const underBar = (rect: Rect): Rect => ({
  ...rect,
  y: rect.y - FRAME_BAR_HEIGHT,
  height: rect.height + FRAME_BAR_HEIGHT,
});

/** `at` around `least`, each edge as far as `full` where that is free; null without room for `least` */
function grownTo(at: Rect, full: Rect, least: Rect, free: Free): Rect | null {
  let place = hull(at, least);
  if (!free(place)) return null;
  const most = edgesOf(hull(at, full));
  for (const edge of ['top', 'left', 'right', 'bottom'] as const) {
    const next = rectOf({ ...edgesOf(place), [edge]: most[edge] });
    if (free(next)) place = next;
  }
  return place;
}

/** `at` around the frames in it, their titles under its own; `at` where there is no room */
function aroundFrames(at: Rect, inner: readonly Rect[], free: Free): Rect {
  const full = around(inner);
  if (!full) return at;
  const [first, ...more] = inner.map(underBar);
  return grownTo(at, full, hull(first, ...more), free) ?? at;
}

const titlesMeet = (a: Rect, b: Rect) =>
  Math.abs(a.y - b.y) < FRAME_BAR_HEIGHT && a.x < b.x + b.width && b.x < a.x + a.width;

/**
 * `close`, larger where its title would lie over that of a frame with some of the same nodes: around
 * a frame wholly in it, else with its top above it and without a side in common. With less room only
 * its title's bar goes above that frame, and with none it stays as close as it is
 */
function clearOf(close: Rect, frames: readonly Rect[], free: Free): Rect {
  const right = (rect: Rect) => rect.x + rect.width;
  const meets = (at: Rect, f: Rect) => {
    if (holds(at, f)) return !leavesFree(at, f);
    const alongside = at.x === f.x || right(at) === right(f);
    return titlesMeet(at, f) || (alongside && titlesMeet(close, f));
  };
  const cleared = (roomy: boolean): Rect | null => {
    /** The frames with no more than their title free */
    const near = new Set<Rect>();
    for (let place = close; ; ) {
      const at = place;
      const met = frames.find(f => (near.has(f) ? titlesMeet(at, f) : meets(at, f)));
      const room = met && around([met]);
      if (!room) return at;
      const x = holds(at, met) || at.x === met.x ? room.x : at.x;
      const end = holds(at, met) || right(at) === right(met) ? right(room) : right(at);
      const full = { ...room, x, width: end - x, height: holds(at, met) ? room.height : 0 };
      const least = { ...at, y: met.y - FRAME_BAR_HEIGHT, height: 0 };
      const next = grownTo(at, roomy ? full : least, least, free);
      if (!next) return null;
      if (!sameData(next, hull(at, full))) near.add(met);
      place = next;
    }
  };
  return cleared(true) ?? cleared(false) ?? close;
}

/**
 * Where a frame goes: around its nodes, then around the frames in it, then clear of the titles of
 * those that share some of its nodes, each as far as it takes in none of the other nodes
 */
function placeOf(
  own: readonly Rect[],
  inner: readonly Rect[],
  shares: readonly Rect[],
  others: readonly Rect[]
): Rect | null {
  const nodes = around(own);
  if (!nodes) return null;
  const free = freeOf(nodes, others);
  return clearOf(aroundFrames(nodes, inner, free), shares, free);
}

/** The frames with some of the nodes in them, neither all of `nodes` nor only them */
const sharing = <F extends Rect>(
  nodes: ReadonlySet<string>,
  frames: readonly { frame: F; own: ReadonlySet<string> }[]
): F[] =>
  frames.flatMap(({ frame, own }) =>
    [...own].some(id => nodes.has(id)) && !isSubset(own, nodes) && !isSubset(nodes, own)
      ? frame
      : []
  );

/**
 * The frames that grow for one put at `place` around `nodes`, at their new places: those of `others`
 * that hold all its nodes and whose title or edge it would cover, and so on outwards. One without
 * room for it stays as it is. One that grows leaves the titles of those that share some of its nodes
 * free, as a new one does
 */
export function grownFrames(
  place: Rect,
  nodes: Iterable<string>,
  rects: NodeRects,
  others: readonly SheetFrame[]
): FramePlace[] {
  const chosen = new Set(nodes);
  if (!chosen.size) return [];
  const put: { place: Rect; own: ReadonlySet<string> }[] = [{ place, own: chosen }];
  const grown = new Map<string, FramePlace & Rect>();
  const all = outwards(others, rects);
  for (const { frame, own } of all) {
    // One that lies in the new place is an inner frame, though it holds the same nodes
    if (!isSubset(chosen, own) || leavesFree(place, frame)) continue;
    const covering = put.filter(p => isSubset(p.own, own) && !leavesFree(frame, p.place));
    if (!covering.length) continue;
    const was = rectOf(edgesOf(frame));
    const free = freeOf(was, othersThan(own, rects));
    const close = aroundFrames(
      was,
      covering.map(p => p.place),
      free
    );
    if (sameData(close, was)) continue;
    // Two that share the nodes grow alike, to the same corner
    const shares = sharing(own, all).map(f => grown.get(f.id) ?? f);
    const next = clearOf(close, shares.map(edgesOf).map(rectOf), free);
    put.push({ place: next, own });
    grown.set(frame.id, { id: frame.id, ...next });
  }
  return [...grown.values()];
}

/** Where a frame goes, and the frames around it that grow for it */
export interface FrameRoom {
  place: Rect;
  others: FramePlace[];
}

/** A new frame around nodes and the frames that go with them; null without nodes */
export function frameAround(
  nodes: Iterable<string>,
  rects: NodeRects,
  frames: readonly SheetFrame[]
): FrameRoom | null {
  const chosen = new Set([...nodes].filter(id => rects.has(id)));
  const own = [...chosen].flatMap(id => rects.get(id) ?? []);
  const place = placeOf(
    own,
    own.length ? framesOfNodes(frames, rects, chosen) : [],
    sharing(chosen, outwards(frames, rects)),
    othersThan(chosen, rects)
  );
  return place && { place, others: grownFrames(place, chosen, rects, frames) };
}

/** *Fit to its nodes*: the frame around what is in it; null when no node is */
export function fittedFrame(
  frame: SheetFrame,
  rects: NodeRects,
  frames: readonly SheetFrame[]
): FrameRoom | null {
  const nodes = new Set(nodesInFrame(frame, rects));
  const others = frames.filter(f => f.id !== frame.id);
  const place = placeOf(
    [...nodes].flatMap(id => rects.get(id) ?? []),
    framesInFrame(frame, frames),
    sharing(nodes, outwards(others, rects)),
    othersThan(nodes, rects)
  );
  return place && { place, others: grownFrames(place, nodes, rects, others) };
}

/**
 * The frames after nodes were placed anew: each with a node that was `laid` out goes around what was
 * in it `before`, one whose own nodes kept their place too, or with room to spare it would lie over
 * those put beside them. One without nodes stays where it is, and the list is the same one when all do
 */
export function refittedFrames(
  frames: readonly SheetFrame[],
  before: NodeRects,
  after: NodeRects,
  laid: { has(id: string): boolean } = after
): readonly SheetFrame[] {
  const placed = new Map(frames.map(f => [f.id, f]));
  const inner: { id: string; own: ReadonlySet<string> }[] = [];
  for (const { frame, own } of outwards(frames, before)) {
    const nodes = [...own].flatMap(id => after.get(id) ?? []);
    if (!nodes.length) continue;
    if ([...own].some(id => laid.has(id))) {
      const within = inner.filter(f => isSubset(f.own, own)).flatMap(f => placed.get(f.id) ?? []);
      const near = inner.flatMap(f => ({ frame: placed.get(f.id) ?? frame, own: f.own }));
      const place = placeOf(nodes, within, sharing(own, near), othersThan(own, after));
      if (place) placed.set(frame.id, { ...frame, ...place });
    }
    inner.push({ id: frame.id, own });
  }
  const next = frames.map(f => placed.get(f.id) ?? f);
  return next.some((f, k) => !sameData(f, frames[k])) ? next : frames;
}

/**
 * The frames once `parts`, with the frames `brought` around them, came in the place of the node
 * `id`: each that had it grows as far as it takes to have them all, clear of their titles, and
 * takes in no other node where there is room beside those
 */
export function framesWithParts(
  frames: readonly SheetFrame[],
  id: string,
  parts: ReadonlySet<string>,
  { before, after, brought }: { before: NodeRects; after: NodeRects; brought: readonly Rect[] }
): readonly SheetFrame[] {
  const nodes = [...parts].flatMap(part => after.get(part) ?? []);
  if (!nodes.length) return frames;
  const [first, ...more] = nodes;
  const placed = new Map<string, { frame: SheetFrame; own: ReadonlySet<string> }>();
  for (const { frame, own } of outwards(frames, before)) {
    if (!own.has(id)) continue;
    const now = new Set([...own, ...parts].filter(one => one !== id));
    const free = freeOf(frame, othersThan(now, after));
    const least = underBar(hull(first, ...more));
    const full = around(nodes) ?? least;
    const isAround = holds(frame, least);
    const close = isAround
      ? rectOf(edgesOf(frame))
      : (grownTo(frame, full, least, free) ?? hull(frame, full));
    const others = [...placed.values()];
    const inner = [
      ...brought,
      ...others.flatMap(p => (isSubset(p.own, now) ? p.frame : [])),
    ].filter(place => !leavesFree(close, place));
    const place = clearOf(aroundFrames(close, inner, free), sharing(now, others), free);
    placed.set(frame.id, { frame: { ...frame, ...place }, own: now });
  }
  const next = frames.map(f => placed.get(f.id)?.frame ?? f);
  return next.some((f, k) => !sameData(f, frames[k])) ? next : frames;
}

/** A frame that lies over nodes that aren't its own */
export interface FrameOver {
  frame: string;
  nodes: string[];
}

/** Each frame that `ownOf` gives nodes for, and the other nodes it lies over, any part of them */
export function framesOver(
  frames: readonly SheetFrame[],
  rects: NodeRects,
  ownOf: (frame: SheetFrame) => ReadonlySet<string> | null
): FrameOver[] {
  return frames.flatMap(frame => {
    const own = ownOf(frame);
    if (!own) return [];
    const nodes = [...rects].flatMap(([id, node]) =>
      !own.has(id) && rectsOverlap(frame, node) ? id : []
    );
    return nodes.length ? [{ frame: frame.id, nodes }] : [];
  });
}

/**
 * The frames over nodes that weren't in them `before`, once `placed` went elsewhere: of those with
 * such a node, or that such a node lies in now
 */
export function arrangedOver(
  was: readonly SheetFrame[],
  now: readonly SheetFrame[],
  before: NodeRects,
  after: NodeRects,
  placed: ReadonlySet<string>
): FrameOver[] {
  const owns = new Map(was.map(frame => [frame.id, new Set(nodesInFrame(frame, before))]));
  return framesOver(now, after, ({ id }) => owns.get(id) ?? null).filter(({ frame, nodes }) =>
    [...nodes, ...(owns.get(frame) ?? [])].some(id => placed.has(id))
  );
}

/** An id none of the sheet's frames has */
export function nextFrameId(frames: readonly SheetFrame[]): string {
  const ids = new Set(frames.map(f => f.id));
  let k = frames.length + 1;
  while (ids.has(`f${k}`)) k++;
  return `f${k}`;
}

/** The colour after the last frame's, the first one for a sheet's first frame */
export function nextFrameColour(frames: readonly SheetFrame[]): ColourName {
  const last = frames.at(-1);
  const at = last ? COLOUR_NAMES.indexOf(frameColour(last)) : -1;
  return COLOUR_NAMES[(at + 1) % COLOUR_NAMES.length];
}

const rounded = ({ x, y, width, height }: Rect): Rect => ({
  x: Math.round(x),
  y: Math.round(y),
  width: Math.max(FRAME_MIN_WIDTH, Math.round(width)),
  height: Math.max(FRAME_MIN_HEIGHT, Math.round(height)),
});

/** The list with one more frame; null when the sheet has as many as it can */
export function withFrame(
  frames: readonly SheetFrame[],
  rect: Rect,
  look: { title?: string; colour?: string } = {},
  others: readonly FramePlace[] = []
): { frames: SheetFrame[]; frame: SheetFrame } | null {
  if (frames.length >= FRAMES_MAX) return null;
  const title = cleanFrameTitle(look.title ?? '');
  const frame: SheetFrame = {
    id: nextFrameId(frames),
    ...(title ? { title } : {}),
    colour: look.colour ?? nextFrameColour(frames),
    ...rounded(rect),
  };
  return { frames: [...withFramesMoved(frames, others), frame], frame };
}

export interface FrameChange {
  /** An empty one takes the title away */
  title?: string;
  colour?: string;
  place?: Rect;
  /** Other frames that get another place with it */
  others?: readonly FramePlace[];
}

/** The list with one frame changed; the same list when it already is so, or has no such frame */
export function withFrameChanged(
  list: readonly SheetFrame[],
  id: string,
  { title, colour, place, others = [] }: FrameChange
): readonly SheetFrame[] {
  const frames = withFramesMoved(list, others);
  const at = frames.findIndex(f => f.id === id);
  if (at < 0) return frames;
  const was = frames[at];
  const next: SheetFrame = {
    ...was,
    ...(colour !== undefined ? { colour } : {}),
    ...(place ? rounded(place) : {}),
  };
  if (title !== undefined) {
    const clean = cleanFrameTitle(title);
    if (clean) next.title = clean;
    else delete next.title;
  }
  const same =
    was.title === next.title &&
    was.colour === next.colour &&
    was.x === next.x &&
    was.y === next.y &&
    was.width === next.width &&
    was.height === next.height;
  if (same) return frames;
  return frames.map((f, k) => (k === at ? next : f));
}

export interface FramePlace {
  id: string;
  x: number;
  y: number;
  /** Without them it keeps its size */
  width?: number;
  height?: number;
}

/** The list with some frames at other places; the same list when none moved */
export function withFramesMoved(
  frames: readonly SheetFrame[],
  places: readonly FramePlace[]
): readonly SheetFrame[] {
  const at = new Map(places.map(p => [p.id, p]));
  let moved = false;
  const next = frames.map(f => {
    const to = at.get(f.id);
    if (!to) return f;
    const { x, y } = movedTo(f, to);
    const { width = f.width, height = f.height } = to;
    if (x === f.x && y === f.y && width === f.width && height === f.height) return f;
    moved = true;
    return { ...f, x, y, width, height };
  });
  return moved ? next : frames;
}

export function withoutFrame(frames: readonly SheetFrame[], id: string): readonly SheetFrame[] {
  const next = frames.filter(f => f.id !== id);
  return next.length === frames.length ? frames : next;
}

export type FrameEdge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

/** The place of a frame whose edge or corner moved by `dx`, `dy`: the other edges stay */
export function resizedFrame(frame: Rect, edge: FrameEdge, dx: number, dy: number): Rect {
  let { x, y, width, height } = frame;
  if (edge.includes('e')) width = Math.max(FRAME_MIN_WIDTH, width + dx);
  if (edge.includes('s')) height = Math.max(FRAME_MIN_HEIGHT, height + dy);
  if (edge.includes('w')) {
    const right = x + width;
    x = Math.min(x + dx, right - FRAME_MIN_WIDTH);
    width = right - x;
  }
  if (edge.includes('n')) {
    const bottom = y + height;
    y = Math.min(y + dy, bottom - FRAME_MIN_HEIGHT);
    height = bottom - y;
  }
  return { x, y, width, height };
}
